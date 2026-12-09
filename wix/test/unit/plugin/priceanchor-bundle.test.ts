import { describe, expect, it } from "vitest";
import { loadPluginBundle } from "#kit/testing/plugin-load";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE = join(HERE, "..", "..", "..", "public", "plugin", "priceanchor-wix.js");

// Loads the REAL built bundle (not the sources) and renders one line with
// an injected client, since the Wix host does not exist in jsdom.
describe("priceanchor bundle", () => {
  it("defines priceanchor-wix and renders one line", async () => {
    const { window } = loadPluginBundle(BUNDLE, "priceanchor-wix");
    const doc = window.document;
    const el = doc.createElement("priceanchor-wix") as unknown as {
      client: unknown;
    } & Element;
    el.setAttribute("api-base", "https://api.test");
    el.setAttribute("product-id", "p-1");
    el.client = {
      // Node's Response: this jsdom build exposes no window.Response, and
      // the bundle only touches ok/status/json.
      fetchWithAuth: async () =>
        new Response(
          JSON.stringify({
            currency: "USD",
            country: "",
            l10n: { prefix: "Lowest price in the last", infix: "days" },
            variants: {
              v1: {
                priceMinor: 800,
                compareAtMinor: null,
                prior: {
                  lowestMinor: 1000,
                  currency: "USD",
                  capturedAt: "2026-11-01T00:00:00.000Z",
                  windowDays: 30,
                },
                former: null,
              },
            },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
    };
    doc.body.appendChild(el);
    const deadline = Date.now() + 5000;
    while (
      !el.querySelector("[data-priceanchor]") &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const root = el.querySelector("[data-priceanchor]");
    expect(root?.getAttribute("data-priceanchor-state")).toBe("ready");
    expect(
      root?.querySelector("[data-priceanchor-line]")?.textContent,
    ).toContain("30");
  });
});
