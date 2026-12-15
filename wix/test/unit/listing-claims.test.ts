import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// PDF export and priority support are not ported to the Wix app
// (wix/src/services/plan.ts); the listing must never advertise them.
const HERE = dirname(fileURLToPath(import.meta.url));
const FILES = [
  join(HERE, "..", "..", "listing", "app.json"),
  join(HERE, "..", "..", "listing", "LISTING.md"),
  join(HERE, "..", "..", "pages", "pricing.html"),
];

describe("listing claims", () => {
  for (const file of FILES) {
    it(`bans unported claims in ${file.split("/").slice(-2).join("/")}`, () => {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/PDF/i);
      expect(text).not.toMatch(/priority support/i);
    });
  }
});
