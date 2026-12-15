import { describe, expect, it } from "vitest";
import * as ShopExport from "../../../app/services/export.server";
import {
  EXPORT_COLUMNS,
  formatMoney,
  rowsToCsv,
  type ExportRow,
} from "../../src/services/export";

const row = (over: Partial<ExportRow> = {}): ExportRow => ({
  productId: "p1",
  variantId: "11",
  market: "default",
  currency: "USD",
  priceMinor: 1999,
  compareAtMinor: 2499,
  capturedAt: new Date("2026-11-19T10:00:00.000Z"),
  source: "webhook",
  ...over,
});

// Oracle mirrors (export-csv.test.ts): identical inputs give identical CSV
// from the Shopify module and the Wix copy, plus the oracle's own values.

describe("export parity", () => {
  it("shares the column order", () => {
    expect([...EXPORT_COLUMNS]).toEqual([...ShopExport.EXPORT_COLUMNS]);
    expect(EXPORT_COLUMNS.join(",")).toBe(
      "product_id,variant_id,market,currency,price,compare_at_price,captured_at,source",
    );
  });

  it("formats minor units with currency", () => {
    for (const [minor, currency, expected] of [
      [1999, "USD", "19.99 USD"],
      [2000, "EUR", "20.00 EUR"],
    ] as const) {
      expect(formatMoney(minor, currency)).toBe(
        ShopExport.formatMoney(minor, currency),
      );
      expect(formatMoney(minor, currency)).toBe(expected);
    }
    expect(formatMoney(null, "USD")).toBe(
      ShopExport.formatMoney(null, "USD"),
    );
    expect(formatMoney(null, "USD")).toBe("");
  });

  it("emits a header plus one RFC-4180 line per row", () => {
    const input = [row()];
    expect(rowsToCsv(input)).toBe(ShopExport.rowsToCsv(input));
    const lines = rowsToCsv(input).split("\r\n").filter(Boolean);
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(","));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(
      "p1,11,default,USD,19.99 USD,24.99 USD,2026-11-19T10:00:00.000Z,webhook",
    );
  });

  it("escapes commas, quotes, and newlines in cells", () => {
    const input = [row({ market: 'de,"x"\n' })];
    expect(rowsToCsv(input)).toBe(ShopExport.rowsToCsv(input));
    expect(rowsToCsv(input)).toContain('"de,""x""\n"');
  });

  it("renders cleared compare-at as an empty cell", () => {
    const input = [row({ compareAtMinor: null })];
    expect(rowsToCsv(input)).toBe(ShopExport.rowsToCsv(input));
    expect(rowsToCsv(input).split("\r\n").filter(Boolean)[1]).toContain(
      "19.99 USD,,2026-11-19",
    );
  });

  it("emits only the header for an empty history", () => {
    expect(rowsToCsv([])).toBe(ShopExport.rowsToCsv([]));
    expect(rowsToCsv([])).toBe(`${EXPORT_COLUMNS.join(",")}\r\n`);
  });
});
