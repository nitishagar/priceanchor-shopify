import type { Context } from "hono";
import { and, eq, sql } from "drizzle-orm";
import { loadConfig, type WixKitConfig } from "#kit/config";
import { createDb, type KitDb } from "#kit/db/client";
import type { InstallRow } from "#kit/db/schema";
import { getProduct } from "#kit/wix/catalog";
import type { FetchFn } from "#kit/wix/transport";
import { parsePriceToMinor } from "../engine/pricing";
import { storefrontHits, trackedProducts } from "../schema";
import {
  priorFor,
  type FormerLine,
  type PriorLine,
} from "../services/prior-price";
import de from "../../plugin/src/locales/de.json";
import enDefault from "../../plugin/src/locales/en.default.json";
import es from "../../plugin/src/locales/es.json";
import fr from "../../plugin/src/locales/fr.json";
import it from "../../plugin/src/locales/it.json";
import nl from "../../plugin/src/locales/nl.json";
import pl from "../../plugin/src/locales/pl.json";
import sv from "../../plugin/src/locales/sv.json";

export interface VariantResponse {
  priceMinor: number;
  compareAtMinor: number | null;
  prior: PriorLine | null;
  former: FormerLine | null;
}

export interface PriorResponse {
  currency: string;
  country: string;
  l10n: { prefix: string; infix: string };
  variants: Record<string, VariantResponse>;
}

const LOCALES: Record<string, typeof enDefault> = {
  de,
  en: enDefault,
  es,
  fr,
  it,
  nl,
  pl,
  sv,
};

function localeStrings(locale: string | undefined): {
  prefix: string;
  infix: string;
} {
  const key = locale?.split("-")[0]?.toLowerCase() ?? "";
  const file = LOCALES[key] ?? enDefault;
  return {
    prefix: file.priceanchor.sentence_prefix,
    infix: file.priceanchor.sentence_infix,
  };
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;
const CACHE_CAP = 500;

function cappedSet<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (!cache.has(key) && cache.size >= CACHE_CAP) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function cappedGet<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

// Isolate-memory caches (TTL 60 s, cap 500 entries): live product price data
// per instance+product, and the full storefront response per instance+product.
const productCache = new Map<string, CacheEntry<Awaited<ReturnType<typeof getProduct>>>>();
const responseCache = new Map<string, CacheEntry<PriorResponse>>();

// Test hook: drops both storefront caches (isolate memory would otherwise
// leak entries across unit tests).
export function clearStorefrontCaches(): void {
  productCache.clear();
  responseCache.clear();
}

// CORS: the header goes only to Wix origins (*.wixsite.com, *.wixstudio.com,
// wix.com) or the install's stored site host. Returns the origin to echo.
export function corsOrigin(
  origin: string | null | undefined,
  siteUrl: string | null | undefined,
): string | null {
  if (!origin) return null;
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (
    host === "wix.com" ||
    host.endsWith(".wixsite.com") ||
    host.endsWith(".wixstudio.com")
  ) {
    return origin;
  }
  if (siteUrl) {
    try {
      if (new URL(siteUrl).hostname.toLowerCase() === host) return origin;
    } catch {
      return null;
    }
  }
  return null;
}

// Builds the prior-price response, or null for a 204: product not tracked
// (which includes products blocked by plan limits — they have no row), or a
// live-price lookup that failed (I18: upstream failure → no line, never 500).
// Current prices are live from Get Product with snapshot fallback; the prior
// and former lines come from recorded history via priorFor.
export async function getPriorResponse(
  db: KitDb,
  config: WixKitConfig,
  install: { instanceId: string },
  productId: string,
  input: { locale?: string; country?: string; fetchFn?: FetchFn } = {},
): Promise<PriorResponse | null> {
  const cacheKey = `${install.instanceId} ${productId} ${input.locale ?? ""} ${input.country ?? ""}`;
  const cached = cappedGet(responseCache, cacheKey);
  if (cached) return cached;
  const tracked = await db
    .select()
    .from(trackedProducts)
    .where(
      and(
        eq(trackedProducts.instanceId, install.instanceId),
        eq(trackedProducts.productId, productId),
      ),
    )
    .limit(1);
  if (!tracked[0]) return null;
  const productKey = `${install.instanceId} ${productId}`;
  let product = cappedGet(productCache, productKey);
  if (!product) {
    try {
      product = await getProduct({
        config,
        instanceId: install.instanceId,
        productId,
        fetchFn: input.fetchFn,
      });
    } catch {
      return null;
    }
    cappedSet(productCache, productKey, product);
  }
  const computed = await priorFor(db, install.instanceId, productId, new Date());
  const lines = computed?.variants ?? {};
  const currency = computed?.currency ?? tracked[0].currency ?? "USD";
  const variants: Record<string, VariantResponse> = {};
  for (const variant of product.variantsInfo?.variants ?? []) {
    const livePrice = parsePriceToMinor(variant.price?.actualPrice?.amount);
    const liveCompare =
      variant.price?.compareAtPrice === undefined ||
      variant.price?.compareAtPrice === null
        ? null
        : parsePriceToMinor(variant.price.compareAtPrice.amount);
    const known = lines[variant.id];
    const priceMinor = livePrice ?? known?.priceMinor ?? null;
    if (priceMinor === null) continue;
    variants[variant.id] = {
      priceMinor,
      compareAtMinor: liveCompare ?? known?.compareAtMinor ?? null,
      prior: known?.prior ?? null,
      former: known?.former ?? null,
    };
  }
  const response: PriorResponse = {
    currency,
    country: input.country ?? "",
    l10n: localeStrings(input.locale),
    variants,
  };
  cappedSet(responseCache, cacheKey, response);
  return response;
}

type StorefrontContext = Context<{
  Bindings: Env;
  Variables: { install: InstallRow; role: "dashboard" | "storefront" };
}>;

// Visitor country from Cloudflare's request metadata. Unknown (or
// non-string) → "" so the plugin renders the EU default, the Shopify
// default. wrangler dev --local reports "US"; production sends the real
// visitor country.
export function visitorCountry(cf: unknown): string {
  const country = (cf as { country?: unknown } | null)?.country;
  return typeof country === "string" ? country : "";
}

// Day-bucketed hit counter backing the overview's 7-day request stat.
// Runs on every guarded GET with a product id (200s and 204s alike).
export async function logStorefrontHit(
  db: KitDb,
  instanceId: string,
  now: Date,
): Promise<void> {
  await db
    .insert(storefrontHits)
    .values({ instanceId, day: now.toISOString().slice(0, 10), count: 1 })
    .onConflictDoUpdate({
      target: [storefrontHits.instanceId, storefrontHits.day],
      set: { count: sql`"storefront_hits"."count" + 1` },
    })
    .run();
}

// GET /storefront/prior?productId=&locale= — behind requireInstall in the
// worker. 204 for untracked products and upstream failures (never 500;
// the plugin renders no line either way).
export async function handlePriorGet(c: StorefrontContext): Promise<Response> {
  const productId = c.req.query("productId");
  if (!productId) return c.json({ error: "bad_request" }, 400);
  const db = createDb(c.env.DB);
  await logStorefrontHit(db, c.var.install.instanceId, new Date());
  let config: WixKitConfig;
  try {
    config = loadConfig(c.env);
  } catch {
    return c.json({ error: "internal" }, 500);
  }
  const request = c.req.raw as Request & { cf?: unknown };
  const country = visitorCountry(request.cf);
  const response = await getPriorResponse(db, config, c.var.install, productId, {
    locale: c.req.query("locale"),
    country,
  });
  if (!response) {
    const res = new Response(null, { status: 204 });
    res.headers.set("cache-control", "no-store");
    const allow = corsOrigin(c.req.header("origin"), c.var.install.siteUrl);
    if (allow) res.headers.set("access-control-allow-origin", allow);
    return res;
  }
  const res = c.json(response);
  res.headers.set("cache-control", "no-store");
  const allow = corsOrigin(c.req.header("origin"), c.var.install.siteUrl);
  if (allow) res.headers.set("access-control-allow-origin", allow);
  return res;
}

// OPTIONS preflight for the same path. Runs WITHOUT the install guard:
// preflights carry no Authorization by design, and guarding them would 401
// every browser call. The actual GET stays guarded.
export async function handlePriorOptions(c: StorefrontContext): Promise<Response> {
  const allow = corsOrigin(
    c.req.header("origin"),
    // Install is unset here (no guard ran); only Wix origins match.
    null,
  );
  const res = new Response(null, { status: 204 });
  if (allow) {
    res.headers.set("access-control-allow-origin", allow);
    res.headers.set("access-control-allow-methods", "GET");
    res.headers.set("access-control-allow-headers", "authorization");
  }
  return res;
}
