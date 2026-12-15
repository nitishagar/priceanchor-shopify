// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));

vi.mock("#kit/plugin/client", () => ({
  authedFetch,
  createSiteClient: vi.fn(() => ({})),
}));

import "../../../plugin/src/priceanchor-wix";
import de from "../../../plugin/src/locales/de.json";

function priorResponse(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mount(markup = ""): Element {
  document.body.innerHTML =
    `<priceanchor-wix api-base="https://api.test" ${markup}></priceanchor-wix>`;
  const el = document.querySelector("priceanchor-wix");
  if (!el) throw new Error("element did not mount");
  return el;
}

function rootOf(el: Element): Element | null {
  return el.querySelector("[data-priceanchor]");
}

function lineText(el: Element): string {
  return (
    el.querySelector("[data-priceanchor-line]")?.textContent ?? ""
  );
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.lang = "";
  vi.clearAllMocks();
});

describe("priceanchor-wix element", () => {
  it("builds data attributes from the response and renders through the engine", async () => {
    vi.mocked(authedFetch).mockResolvedValue(jsonResponse(priorResponse()));
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
    const root = rootOf(el)!;
    expect(root.getAttribute("data-price-minor")).toBe("800");
    expect(root.getAttribute("data-country")).toBe("");
    expect(root.getAttribute("data-currency")).toBe("USD");
    expect(root.getAttribute("data-l10n-prefix")).toBe(
      "Lowest price in the last",
    );
    expect(JSON.parse(root.getAttribute("data-prior") ?? "")).toMatchObject({
      lowestMinor: 1000,
      windowDays: 30,
    });
    // Rendered by the unchanged priceanchor.js, not by this element.
    expect(root.getAttribute("data-priceanchor-state")).toBe("ready");
    expect(lineText(el)).toContain("30");
    expect(lineText(el)).toContain("10");
  });

  it("renders the US former-price suffix from lastOfferedAt", async () => {
    vi.mocked(authedFetch).mockResolvedValue(
      jsonResponse(
        priorResponse({
          country: "US",
          variants: {
            v1: {
              priceMinor: 8000,
              compareAtMinor: null,
              prior: null,
              former: {
                lowestMinor: 9800,
                currency: "USD",
                lastOfferedAt: "2026-10-15T00:00:00.000Z",
                windowDays: 90,
              },
            },
          },
        }),
      ),
    );
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
    expect(rootOf(el)?.getAttribute("data-priceanchor-state")).toBe("ready");
    expect(lineText(el)).toContain("Previously");
    expect(lineText(el)).toContain("last offered");
    expect(lineText(el)).toContain("Oct 2026");
  });

  it("renders the EU line for a Canadian visitor", async () => {
    vi.mocked(authedFetch).mockResolvedValue(
      jsonResponse(
        priorResponse({
          country: "CA",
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
              former: {
                lowestMinor: 900,
                currency: "USD",
                lastOfferedAt: "2026-10-01T00:00:00.000Z",
                windowDays: 90,
              },
            },
          },
        }),
      ),
    );
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
    // Canada is not US: the EU 30-day line renders, not the former price.
    expect(rootOf(el)?.getAttribute("data-priceanchor-state")).toBe("ready");
    expect(lineText(el)).toContain("30");
    expect(lineText(el)).not.toContain("Previously");
  });

  it("re-renders the other variant when selectedVariantId changes", async () => {
    const payload = priorResponse({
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
        v2: {
          priceMinor: 1500,
          compareAtMinor: null,
          prior: {
            lowestMinor: 2000,
            currency: "USD",
            capturedAt: "2026-11-01T00:00:00.000Z",
            windowDays: 30,
          },
          former: null,
        },
      },
    });
    // Fresh Response per fetch: a body can only be consumed once.
    vi.mocked(authedFetch).mockImplementation(async () =>
      jsonResponse(payload),
    );
    const el = mount('product-id="p-1" selected-variant-id="v1"');
    await vi.waitFor(() =>
      expect(rootOf(el)?.getAttribute("data-price-minor")).toBe("800"),
    );
    el.setAttribute("selected-variant-id", "v2");
    await vi.waitFor(() =>
      expect(rootOf(el)?.getAttribute("data-price-minor")).toBe("1500"),
    );
    expect(lineText(el)).toContain("20");
  });

  it("shows the line below the prior, hides it at or above", async () => {
    for (const [priceMinor, visible] of [
      [800, true],
      [1000, false],
      [1200, false],
    ] as const) {
      vi.mocked(authedFetch).mockResolvedValue(
        jsonResponse(
          priorResponse({
            variants: {
              v1: {
                priceMinor,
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
        ),
      );
      const el = mount('product-id="p-1"');
      await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
      expect(rootOf(el)?.getAttribute("data-priceanchor-state")).toBe(
        visible ? "ready" : "missing",
      );
      document.body.innerHTML = "";
      vi.clearAllMocks();
    }
  });

  it("renders nothing on 204", async () => {
    vi.mocked(authedFetch).mockResolvedValue(new Response(null, { status: 204 }));
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(authedFetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rootOf(el)).toBeNull();
    expect(el.innerHTML).toBe("");
  });

  it("renders nothing on transport failure", async () => {
    vi.mocked(authedFetch).mockResolvedValue(null);
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(authedFetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rootOf(el)).toBeNull();
  });

  it("uses the locale strings from the response", async () => {
    document.documentElement.lang = "de-DE";
    vi.mocked(authedFetch).mockResolvedValue(
      jsonResponse(
        priorResponse({
          currency: "EUR",
          l10n: {
            prefix: de.priceanchor.sentence_prefix,
            infix: de.priceanchor.sentence_infix,
          },
        }),
      ),
    );
    const el = mount('product-id="p-1"');
    await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
    expect(rootOf(el)?.getAttribute("data-l10n-prefix")).toBe(
      de.priceanchor.sentence_prefix,
    );
    expect(lineText(el)).toContain(de.priceanchor.sentence_prefix);
    const url = String(vi.mocked(authedFetch).mock.calls[0]?.[1] ?? "");
    expect(url).toContain("locale=de");
  });

  it("applies a property set before load", async () => {
    vi.mocked(authedFetch).mockResolvedValue(jsonResponse(priorResponse()));
    const el = document.createElement("priceanchor-wix") as unknown as
      Element & {
        productId: string;
      };
    el.setAttribute("api-base", "https://api.test");
    // Pre-load assignment: an own data property shadowing the prototype
    // setter, as happens when Wix sets props before this code loads.
    Object.defineProperty(el, "productId", {
      value: "pre-load",
      writable: true,
      enumerable: true,
      configurable: true,
    });
    document.body.appendChild(el);
    await vi.waitFor(() => expect(authedFetch).toHaveBeenCalled());
    const url = String(vi.mocked(authedFetch).mock.calls[0]?.[1] ?? "");
    expect(url).toContain("productId=pre-load");
    await vi.waitFor(() => expect(rootOf(el)).not.toBeNull());
  });

  it("renders nothing for an unknown selected variant", async () => {
    vi.mocked(authedFetch).mockResolvedValue(jsonResponse(priorResponse()));
    const el = mount('product-id="p-1" selected-variant-id="nope"');
    await vi.waitFor(() => expect(authedFetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rootOf(el)).toBeNull();
  });

  it("picks the cheapest variant when none is selected", async () => {
    vi.mocked(authedFetch).mockResolvedValue(
      jsonResponse(
        priorResponse({
          variants: {
            v1: {
              priceMinor: 1200,
              compareAtMinor: null,
              prior: null,
              former: null,
            },
            v2: {
              priceMinor: 800,
              compareAtMinor: null,
              prior: null,
              former: null,
            },
          },
        }),
      ),
    );
    const el = mount('product-id="p-1"');
    await vi.waitFor(() =>
      expect(rootOf(el)?.getAttribute("data-price-minor")).toBe("800"),
    );
  });

  it("fetches nothing without a product id", async () => {
    const el = mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(authedFetch).not.toHaveBeenCalled();
    expect(rootOf(el)).toBeNull();
  });

  it("requests the product and locale from the api base", async () => {
    vi.mocked(authedFetch).mockResolvedValue(jsonResponse(priorResponse()));
    mount('product-id="p-9"');
    await vi.waitFor(() => expect(authedFetch).toHaveBeenCalled());
    const url = String(vi.mocked(authedFetch).mock.calls[0]?.[1] ?? "");
    expect(url).toBe(
      "https://api.test/storefront/prior?productId=p-9&locale=en",
    );
  });
});
