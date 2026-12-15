import "./engine/priceanchor.js";
import { authedFetch, createSiteClient, type SiteClient } from "#kit/plugin/client";
import { WixPluginElement } from "#kit/plugin/element";
import type {
  PriorResponse,
  VariantResponse,
} from "../../src/routes/storefront";

declare const __PRICEANCHOR_API_BASE__: string | undefined;
declare const __PRICEANCHOR_APP_ID__: string | undefined;

const BUILD_API_BASE =
  typeof __PRICEANCHOR_API_BASE__ !== "undefined"
    ? __PRICEANCHOR_API_BASE__
    : "";
const APP_ID =
  typeof __PRICEANCHOR_APP_ID__ !== "undefined" ? __PRICEANCHOR_APP_ID__ : "";

// Origin of this bundle's own script tag, captured at eval while
// document.currentScript still points at us (null under eval() and for
// async-loaded scripts, in which case later fallbacks apply).
function captureScriptOrigin(): string {
  try {
    const src = (document.currentScript as HTMLScriptElement | null)?.src;
    return src ? new URL(src).origin : "";
  } catch {
    return "";
  }
}

const EVAL_SCRIPT_ORIGIN =
  typeof document === "undefined" ? "" : captureScriptOrigin();

// Site Plugin element for the Wix Stores product page. On connect and on
// every productId/selectedVariantId change it fetches the prior-price data
// for the product, renders an inner [data-priceanchor] root for the selected
// variant (the cheapest when none is selected), and dispatches
// priceanchor:variant so the copied, unchanged priceanchor.js renders the
// line. 204s, failures, and unknown selections render nothing.
export class PriceAnchorWix extends WixPluginElement {
  private siteClient: SiteClient | undefined;
  private fetchSeq = 0;
  private unsubscribe: (() => void) | null = null;

  // Test seam: Wix never sets this. The bundle test injects a canned client
  // because the real Wix host does not exist in jsdom.
  set client(value: SiteClient | undefined) {
    this.siteClient = value;
  }

  get client(): SiteClient | undefined {
    return this.siteClient;
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (!this.unsubscribe) {
      this.unsubscribe = this.subscribe(() => {
        void this.refresh();
      });
    }
    void this.refresh();
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private resolveApiBase(): string {
    const attr = this.getAttribute("api-base");
    if (attr) return attr.replace(/\/$/, "");
    if (BUILD_API_BASE) return BUILD_API_BASE.replace(/\/$/, "");
    if (EVAL_SCRIPT_ORIGIN) return EVAL_SCRIPT_ORIGIN;
    return window.location.origin;
  }

  private async refresh(): Promise<void> {
    const seq = (this.fetchSeq += 1);
    const { productId, selectedVariantId } = this.getState();
    if (!productId) {
      this.clear();
      return;
    }
    const locale =
      document.documentElement?.lang?.split("-")[0]?.toLowerCase() || "en";
    const url =
      `${this.resolveApiBase()}/storefront/prior` +
      `?productId=${encodeURIComponent(productId)}` +
      `&locale=${encodeURIComponent(locale)}`;
    if (!this.siteClient) {
      try {
        this.siteClient = createSiteClient(APP_ID);
      } catch {
        this.clear();
        return;
      }
    }
    const res = await authedFetch(this.siteClient, url);
    if (seq !== this.fetchSeq) return;
    if (!res || !res.ok || res.status === 204) {
      this.clear();
      return;
    }
    let data: PriorResponse;
    try {
      data = (await res.json()) as PriorResponse;
    } catch {
      this.clear();
      return;
    }
    if (seq !== this.fetchSeq) return;
    this.render(data, selectedVariantId);
  }

  private render(
    data: PriorResponse,
    selectedVariantId: string | undefined,
  ): void {
    const entries = Object.entries(data.variants ?? {});
    let picked: [string, VariantResponse] | undefined;
    if (selectedVariantId) {
      picked = entries.find(([id]) => id === selectedVariantId);
      if (!picked) {
        // Never show another variant's line for an unknown selection.
        this.clear();
        return;
      }
    } else {
      picked = entries.sort((a, b) => a[1].priceMinor - b[1].priceMinor)[0];
      if (!picked) {
        this.clear();
        return;
      }
    }
    const [, variant] = picked;
    const root = document.createElement("div");
    root.setAttribute("data-priceanchor", "");
    if (variant.prior) {
      root.setAttribute("data-prior", JSON.stringify(variant.prior));
    }
    if (variant.former) {
      root.setAttribute("data-former", JSON.stringify(variant.former));
    }
    root.setAttribute("data-price-minor", String(variant.priceMinor));
    root.setAttribute("data-country", data.country ?? "");
    root.setAttribute("data-currency", data.currency ?? "USD");
    root.setAttribute("data-l10n-prefix", data.l10n?.prefix ?? "");
    root.setAttribute("data-l10n-infix", data.l10n?.infix ?? "");
    const line = document.createElement("div");
    line.setAttribute("data-priceanchor-line", "");
    root.appendChild(line);
    this.replaceChildren(root);
    root.dispatchEvent(
      new CustomEvent("priceanchor:variant", {
        bubbles: true,
        detail: { priceMinor: variant.priceMinor },
      }),
    );
  }

  private clear(): void {
    this.replaceChildren();
  }
}

customElements.define("priceanchor-wix", PriceAnchorWix);
