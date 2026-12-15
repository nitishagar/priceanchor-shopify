import { beforeEach, describe, expect, it } from "vitest";
import type { WixKitConfig } from "#kit/config";
import { createDb } from "#kit/db/client";
import { createStubFetch } from "#kit/testing/fake-wix";
import { resetAppTokenCache } from "#kit/wix/app-token";
import {
  checkPlanAllowsProduct,
  getPlanLimits,
  reconcilePlans,
} from "../../src/services/plan";
import {
  createFakeStore,
  installRow,
  trackedProductRow,
} from "../helpers/fake-store";

const STANDARD_PRODUCT_ID = "e8f429d5-0a6a-468f-8044-87f519a53202";
const UNLIMITED_PRODUCT_ID = "f9b430e6-1b7b-5790-9155-98f62a643313";

function config(): WixKitConfig {
  return {
    appId: "test-app-id",
    appSecret: "test-app-secret",
    publicKeyPem: "",
    cronSecret: null,
    plans: [
      { plan: "free", productId: "", name: "Free" },
      { plan: "standard", productId: STANDARD_PRODUCT_ID, name: "Standard" },
      { plan: "unlimited", productId: UNLIMITED_PRODUCT_ID, name: "Unlimited" },
    ],
    apiBaseUrl: "https://fake.test",
  };
}

function tracked(n: number, instanceId = "inst-1") {
  return Array.from({ length: n }, (_, i) =>
    trackedProductRow({ instance_id: instanceId, product_id: `prod-${i}` }),
  );
}

describe("checkPlanAllowsProduct", () => {
  it("pins 25 / 250 / unlimited product limits", async () => {
    const free = createFakeStore({
      installs: [installRow({ plan: "free" })],
      tracked: tracked(25),
    });
    const freeCheck = await checkPlanAllowsProduct(
      createDb(free.db),
      "inst-1",
    );
    expect(freeCheck.allowed).toBe(false);
    expect(freeCheck.limit).toBe(25);
    expect(freeCheck.currentCount).toBe(25);

    const room = createFakeStore({
      installs: [installRow({ plan: "free" })],
      tracked: tracked(24),
    });
    expect(
      (await checkPlanAllowsProduct(createDb(room.db), "inst-1")).allowed,
    ).toBe(true);

    const standard = createFakeStore({
      installs: [installRow({ plan: "standard" })],
      tracked: tracked(250),
    });
    const standardCheck = await checkPlanAllowsProduct(
      createDb(standard.db),
      "inst-1",
    );
    expect(standardCheck.allowed).toBe(false);
    expect(standardCheck.limit).toBe(250);

    const unlimited = createFakeStore({
      installs: [installRow({ plan: "unlimited" })],
      tracked: tracked(1000),
    });
    const unlimitedCheck = await checkPlanAllowsProduct(
      createDb(unlimited.db),
      "inst-1",
    );
    expect(unlimitedCheck.allowed).toBe(true);
    expect(unlimitedCheck.limit).toBe(Infinity);
  });

  it("grants CSV export and stale guard from Standard", async () => {
    expect(getPlanLimits("free")).toMatchObject({
      exportCsv: false,
      staleGuard: false,
    });
    const store = createFakeStore({
      installs: [installRow({ plan: "standard" })],
    });
    const check = await checkPlanAllowsProduct(createDb(store.db), "inst-1");
    expect(check).toMatchObject({
      allowed: true,
      exportCsv: true,
      staleGuard: true,
      autoClear: false,
    });
  });

  it("grants auto-clear only on Unlimited", async () => {
    expect(getPlanLimits("standard").autoClear).toBe(false);
    expect(getPlanLimits("unlimited").autoClear).toBe(true);
    const store = createFakeStore({
      installs: [installRow({ plan: "unlimited" })],
    });
    const check = await checkPlanAllowsProduct(createDb(store.db), "inst-1");
    expect(check.autoClear).toBe(true);
  });

  it("a downgrade keeps data and blocks new products", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "free" })],
      tracked: tracked(30),
    });
    const check = await checkPlanAllowsProduct(createDb(store.db), "inst-1");
    expect(check.allowed).toBe(false);
    expect(check.currentCount).toBe(30);
    expect(store.tracked.size).toBe(30);
  });

  it("falls back to free on unknown plans, denies unknown installs", async () => {
    const store = createFakeStore({
      installs: [installRow({ plan: "legacy-grandfathered" })],
      tracked: tracked(25),
    });
    const check = await checkPlanAllowsProduct(createDb(store.db), "inst-1");
    expect(check.allowed).toBe(false);
    expect(check.limit).toBe(25);
    const missing = await checkPlanAllowsProduct(
      createDb(store.db),
      "inst-9",
    );
    expect(missing.allowed).toBe(false);
    expect(missing.reason).toBe("Install not found");
  });
});

describe("reconcilePlans", () => {
  beforeEach(() => {
    resetAppTokenCache();
  });

  const paid = (packageName: string) => ({
    instance: {
      instanceId: "inst-1",
      isFree: false,
      billing: {
        packageName,
        timeStamp: "2026-11-01T00:00:00.000Z",
        autoRenewing: true,
      },
    },
  });

  it("converges installs to the Wix-reported plan", async () => {
    const store = createFakeStore({
      installs: [
        installRow({ instance_id: "inst-1", plan: "free" }),
        installRow({
          instance_id: "inst-2",
          plan: "free",
          status: "revoked",
        }),
      ],
    });
    // Token responses carry the install so the stub can route instances.
    let calls = 0;
    const { fetchFn } = createStubFetch((url) => {
      const { pathname } = new URL(url);
      if (pathname === "/oauth2/token") {
        calls += 1;
        return new Response(
          JSON.stringify({
            access_token: `tok-inst-${calls}`,
            expires_in: 3600,
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(paid("Standard")), {
        headers: { "content-type": "application/json" },
      });
    });
    const summary = await reconcilePlans(createDb(store.db), config(), {
      fetchFn,
    });
    expect(summary).toMatchObject({ checked: 1, changed: 1, errors: [] });
    expect(store.installs.get("inst-1")?.plan).toBe("standard");
    expect(store.installs.get("inst-1")?.plan_updated_at).toBe(
      "2026-11-01T00:00:00.000Z",
    );
    expect(store.installs.get("inst-2")?.plan).toBe("free");
  });

  it("flags unknown packages and collects upstream failures", async () => {
    const store = createFakeStore({
      installs: [
        installRow({ instance_id: "inst-1", plan: "standard" }),
        installRow({ instance_id: "inst-2", plan: "free" }),
      ],
    });
    const { fetchFn } = createStubFetch((url, init) => {
      const { pathname } = new URL(url);
      if (pathname === "/oauth2/token") {
        const body = JSON.parse((init.body as string) ?? "{}") as {
          instance_id?: string;
        };
        return new Response(
          JSON.stringify({
            access_token: `tok-${body.instance_id}`,
            expires_in: 3600,
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      const auth =
        (init.headers as Record<string, string> | undefined)?.authorization ??
        "";
      if (auth === "tok-inst-1") {
        return new Response(JSON.stringify(paid("Mystery Plan")), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ message: "boom" }), { status: 500 });
    });
    const summary = await reconcilePlans(createDb(store.db), config(), {
      fetchFn,
      now: () => new Date("2026-12-06T00:00:00.000Z"),
    });
    expect(summary.checked).toBe(2);
    expect(summary.changed).toBe(1);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.instanceId).toBe("inst-2");
    expect(store.installs.get("inst-1")?.plan).toBe("free");
    expect(store.installs.get("inst-1")?.plan_flags).toBe('["plan_unknown"]');
    // The failed install keeps its row untouched.
    expect(store.installs.get("inst-2")?.plan).toBe("free");
  });
});
