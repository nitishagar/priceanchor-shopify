import { desc, eq } from "drizzle-orm";
import type { KitDb } from "#kit/db/client";
import { priceSnapshots, trackedProducts } from "../schema";

// CSV export, copied as functions from app/services/export.server.ts (the
// PDF writer is not ported). Column order, money format ("19.99 USD"), and
// CRLF framing are verbatim so Omnibus evidence matches the Shopify app.

export interface ExportRow {
  productId: string;
  variantId: string;
  market: string;
  currency: string;
  priceMinor: number;
  compareAtMinor: number | null;
  capturedAt: Date;
  source: string;
}

export const EXPORT_COLUMNS = [
  "product_id",
  "variant_id",
  "market",
  "currency",
  "price",
  "compare_at_price",
  "captured_at",
  "source",
] as const;

export function formatMoney(minor: number | null, currency: string): string {
  if (minor === null) return "";
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function rowsToCsv(rows: ExportRow[]): string {
  const lines = [EXPORT_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.productId,
        r.variantId,
        r.market,
        r.currency,
        formatMoney(r.priceMinor, r.currency),
        formatMoney(r.compareAtMinor, r.currency),
        r.capturedAt.toISOString(),
        r.source,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

// Newest-first, capped at 10,000 rows like the Shopify loader. Single market:
// every row carries market "default" (B8: no multi-currency).
export async function loadExportRows(
  db: KitDb,
  instanceId: string,
): Promise<ExportRow[]> {
  const tracked = await db
    .select({
      productId: trackedProducts.productId,
      currency: trackedProducts.currency,
    })
    .from(trackedProducts)
    .where(eq(trackedProducts.instanceId, instanceId));
  const currencies = new Map(tracked.map((t) => [t.productId, t.currency ?? "USD"]));
  const snapshots = await db
    .select()
    .from(priceSnapshots)
    .where(eq(priceSnapshots.instanceId, instanceId))
    .orderBy(desc(priceSnapshots.capturedAt))
    .limit(10000);
  return snapshots.map((s) => ({
    productId: s.productId,
    variantId: s.variantId,
    market: "default",
    currency: currencies.get(s.productId) ?? "USD",
    priceMinor: s.priceMinor,
    compareAtMinor: s.compareAtMinor,
    capturedAt: new Date(s.capturedAt),
    source: s.source,
  }));
}
