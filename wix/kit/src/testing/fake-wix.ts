// Fake Wix HTTP server for the integration harness, serving the documented
// endpoint shapes from test/fixtures/wix (resolved relative to this file, so
// the identical code works vendored). Template placeholders and timestamps
// are substituted with live test values on every response.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const TEST_APP_ID = "test-app-id";
export const TEST_APP_SECRET = "test-app-secret";
export const TEST_CRON_SECRET = "test-cron-secret";
// Public key only: safe to commit (gitleaks flags private keys, never these).
export const TEST_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
dGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5
-----END PUBLIC KEY-----`;
export const TEST_INSTANCE_ID = "test-instance-id";
export const TEST_SITE_ID = "test-site-id";
export const TEST_VISITOR_TOKEN = "test-visitor-token";
export const TEST_STANDARD_PRODUCT_ID = "e8f429d5-0a6a-468f-8044-87f519a53202";
export const TEST_GROWTH_PRODUCT_ID = "f1a2b3c4-0a6a-468f-8044-87f519a53202";
export const TEST_SCALE_PRODUCT_ID = "a2b3c4d5-0a6a-468f-8044-87f519a53202";
export const TEST_WIX_PLANS = JSON.stringify([
  {
    plan: "free",
    productId: "",
    name: "Free",
  },
  {
    plan: "standard",
    productId: TEST_STANDARD_PRODUCT_ID,
    name: "Standard",
  },
  {
    plan: "growth",
    productId: TEST_GROWTH_PRODUCT_ID,
    name: "Growth",
  },
  {
    plan: "scale",
    productId: TEST_SCALE_PRODUCT_ID,
    name: "Scale",
  },
]);

export interface FakeWixRequest {
  method: string;
  path: string;
  body: unknown;
}

export interface FakeWixFailRule {
  method?: string;
  pathPrefix?: string;
  status: number;
  times: number;
}

export interface StubFetchCall {
  method: string;
  url: string;
  init: RequestInit;
}

// In-process fetch stub for unit tests: records every call and answers from
// the test's implementation. Ports use this (and createFakeWixStub below)
// instead of hand-rolled fetch doubles.
export function createStubFetch(
  impl: (url: string, init: RequestInit) => Response | Promise<Response>,
): { fetchFn: typeof fetch; calls: StubFetchCall[] } {
  const calls: StubFetchCall[] = [];
  const fetchFn = (async (url: unknown, init?: unknown) => {
    const call = {
      method: ((init as RequestInit | undefined)?.method ?? "GET").toUpperCase(),
      url: String(url),
      init: (init ?? {}) as RequestInit,
    };
    calls.push(call);
    return impl(call.url, call.init);
  }) as typeof fetch;
  return { fetchFn, calls };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Pre-wired Wix stub answering every documented endpoint from the fixtures:
// token minting, Token Info (known visitor token only), product query (one
// page), product query-variants (one page), product get, inventory get,
// redirect create/delete, app instance, and checkout. Anything else is a 404.
export function createFakeWixStub(): {
  fetchFn: typeof fetch;
  calls: StubFetchCall[];
} {
  return createStubFetch((url, init) => {
    const { pathname } = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    const body = ((): unknown => {
      try {
        return init.body ? JSON.parse(init.body as string) : null;
      } catch {
        return null;
      }
    })();
    if (method === "POST" && pathname === "/oauth2/token") {
      return jsonResponse({
        ...(fixture("create-access-token-response.json") as Record<string, unknown>),
        access_token: "fake-app-token",
      });
    }
    if (method === "POST" && pathname === "/oauth2/token-info") {
      const token = (body as { token?: unknown } | null)?.token;
      if (token !== TEST_VISITOR_TOKEN) return jsonResponse({ active: false });
      const now = Math.floor(Date.now() / 1000);
      return jsonResponse({
        ...(fixture("token-info-response.json") as Record<string, unknown>),
        active: true,
        subjectType: "VISITOR",
        subjectId: "visitor-1",
        exp: now + 300,
        iat: now,
        clientId: TEST_APP_ID,
        siteId: TEST_SITE_ID,
        instanceId: TEST_INSTANCE_ID,
      });
    }
    if (method === "POST" && pathname === "/stores/v3/products/query") {
      return jsonResponse(fixture("product-query-page.json"));
    }
    if (
      method === "POST" &&
      pathname === "/stores/v3/products/query-variants"
    ) {
      return jsonResponse(fixture("product-query-variants.json"));
    }
    if (method === "GET" && pathname.startsWith("/stores/v3/products/")) {
      return jsonResponse(fixture("product-get.json"));
    }
    if (method === "GET" && pathname.startsWith("/stores/v3/inventory-items/")) {
      return jsonResponse(fixture("inventory-item-get.json"));
    }
    if (
      method === "POST" &&
      pathname === "/seo-redirects-service/v1/create-redirect"
    ) {
      return jsonResponse(fixture("redirect-create-response.json"));
    }
    if (
      method === "DELETE" &&
      pathname.startsWith("/seo-redirects-service/v1/redirects/")
    ) {
      return jsonResponse({});
    }
    if (method === "GET" && pathname === "/apps/v1/instance") {
      return jsonResponse(fixture("app-instance-paid.json"));
    }
    if (method === "POST" && pathname === "/apps/v1/checkout") {
      return jsonResponse(fixture("checkout-response.json"));
    }
    return jsonResponse({ error: "not_found" }, 404);
  });
}

export interface FakeWixServer {
  url: string;
  requests: FakeWixRequest[];
  stop: () => Promise<void>;
}

const fixtureCache = new Map<string, unknown>();

function fixture(name: string): unknown {
  const hit = fixtureCache.get(name);
  if (hit !== undefined) return structuredClone(hit);
  const dir = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "test",
    "fixtures",
    "wix",
  );
  const parsed: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
  fixtureCache.set(name, parsed);
  return structuredClone(parsed);
}

function hasCursor(body: unknown): boolean {
  const query = (body as { query?: unknown } | null)?.query as {
    cursorPaging?: unknown;
  } | null;
  const cursor = (query?.cursorPaging as { cursor?: unknown } | null)?.cursor;
  return typeof cursor === "string" && cursor !== "";
}

function parseFailRules(body: unknown): FakeWixFailRule[] {
  const rules = (body as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rules)) return [];
  const out: FakeWixFailRule[] = [];
  for (const rule of rules) {
    const r = (rule ?? {}) as Record<string, unknown>;
    out.push({
      method:
        typeof r.method === "string" ? r.method.toUpperCase() : undefined,
      pathPrefix: typeof r.pathPrefix === "string" ? r.pathPrefix : undefined,
      status: typeof r.status === "number" ? r.status : 500,
      times: typeof r.times === "number" && r.times >= 0 ? r.times : Infinity,
    });
  }
  return out;
}

export async function startFakeWix(): Promise<FakeWixServer> {
  const requests: FakeWixRequest[] = [];
  let failRules: FakeWixFailRule[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      let body: unknown = null;
      try {
        body = raw ? (JSON.parse(raw) as unknown) : null;
      } catch {
        body = null;
      }
      const method = (req.method ?? "GET").toUpperCase();
      const send = (status: number, payload: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      // Test-control endpoints (never logged, never failed): ports assert
      // upstream call counts from the log and inject failures through it.
      if (req.method === "GET" && url.pathname === "/__test/log") {
        send(200, { requests });
        return;
      }
      if (req.method === "POST" && url.pathname === "/__test/log/reset") {
        requests.length = 0;
        send(200, {});
        return;
      }
      if (req.method === "POST" && url.pathname === "/__test/failures") {
        failRules = parseFailRules(body);
        send(200, { rules: failRules.length });
        return;
      }
      const rule = failRules.find(
        (r) =>
          r.times > 0 &&
          (!r.method || r.method === method) &&
          (!r.pathPrefix || url.pathname.startsWith(r.pathPrefix)),
      );
      // Attempts are logged even when failed, so tests can assert retries.
      requests.push({ method, path: url.pathname, body });
      if (rule) {
        rule.times -= 1;
        send(rule.status, { message: "injected failure" });
        return;
      }
      if (req.method === "POST" && url.pathname === "/oauth2/token-info") {
        const token = (body as { token?: unknown } | null)?.token;
        if (token === TEST_VISITOR_TOKEN) {
          const now = Math.floor(Date.now() / 1000);
          const info = fixture("token-info-response.json") as Record<
            string,
            unknown
          >;
          send(200, {
            ...info,
            active: true,
            subjectType: "VISITOR",
            subjectId: "visitor-1",
            exp: now + 300,
            iat: now,
            clientId: TEST_APP_ID,
            siteId: TEST_SITE_ID,
            instanceId: TEST_INSTANCE_ID,
          });
        } else {
          send(200, { active: false });
        }
        return;
      }
      if (req.method === "POST" && url.pathname === "/oauth2/token") {
        const issued = fixture("create-access-token-response.json") as Record<
          string,
          unknown
        >;
        send(200, { ...issued, access_token: "fake-app-token" });
        return;
      }
      if (req.method === "POST" && url.pathname === "/apps/v1/checkout") {
        send(200, fixture("checkout-response.json"));
        return;
      }
      if (req.method === "GET" && url.pathname === "/apps/v1/instance") {
        send(200, fixture("app-instance-paid.json"));
        return;
      }
      // Catalog pages for port sync/storefront tests. Filters are ignored
      // (the fixtures are the whole catalog); a cursor returns the empty
      // second page so cursor-following clients terminate.
      if (
        req.method === "POST" &&
        url.pathname === "/stores/v3/products/query"
      ) {
        send(
          200,
          hasCursor(body)
            ? { products: [], pagingMetadata: { count: 0, hasNext: false } }
            : fixture("product-query-page.json"),
        );
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === "/stores/v3/products/query-variants"
      ) {
        send(
          200,
          hasCursor(body)
            ? { variants: [], pagingMetadata: { count: 0, hasNext: false } }
            : fixture("product-query-variants.json"),
        );
        return;
      }
      if (
        req.method === "GET" &&
        url.pathname.startsWith("/stores/v3/products/")
      ) {
        send(200, fixture("product-get.json"));
        return;
      }
      if (
        req.method === "GET" &&
        url.pathname.startsWith("/stores/v3/inventory-items/")
      ) {
        send(200, fixture("inventory-item-get.json"));
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === "/seo-redirects-service/v1/create-redirect"
      ) {
        const redirect = (
          (body as { redirect?: unknown } | null)?.redirect ?? {}
        ) as Record<string, unknown>;
        send(200, {
          redirect: {
            id: redirect.id ?? "00000000-0000-0000-0000-000000000000",
            from: redirect.from ?? "",
            to: redirect.to ?? "",
          },
        });
        return;
      }
      if (
        req.method === "DELETE" &&
        url.pathname.startsWith("/seo-redirects-service/v1/redirects/")
      ) {
        send(200, {});
        return;
      }
      send(404, { error: "not_found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
