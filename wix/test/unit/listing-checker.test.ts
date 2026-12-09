import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "..", "scripts", "check-listing.mjs");
const DISCLAIMER = "This app is a tool, not legal or tax advice.";

function validApp(overrides: Record<string, unknown> = {}) {
  return {
    name: "RestockRoute",
    tagline: "Out-of-stock redirects to similar products.",
    description: "Detects sellouts and redirects shoppers to substitutes.",
    category: "Stores",
    prerequisites: ["Wix Stores"],
    features: [
      "Sellout detection from inventory events",
      "Real 301 redirects to substitutes",
      "Replacement finder over collections and titles",
      "Banner and grid for unmatched sellouts",
      "Restock restoration of redirects",
    ],
    urls: {
      privacy: "https://example.com/privacy",
      terms: "https://example.com/terms",
      support: "https://example.com/support",
      dashboard: "https://example.com/dashboard",
    },
    supportEmail: "hello@applair.in",
    ...overrides,
  };
}

// Builds tmp/<repo>/wix/listing/... so sibling discovery works like the
// real ~/repos/learn layout; returns the listing dir of repo-a.
function fixtureRepos(
  appA: Record<string, unknown>,
  appB: Record<string, unknown> | null,
  listingMd = `# Listing\n\n${DISCLAIMER}\n`,
): string {
  const root = mkdtempSync(join(tmpdir(), "listing-"));
  const dirA = join(root, "repo-a", "wix", "listing");
  mkdirSync(join(dirA, "screenshots"), { recursive: true });
  writeFileSync(join(dirA, "app.json"), JSON.stringify(appA));
  writeFileSync(join(dirA, "LISTING.md"), listingMd);
  writeFileSync(
    join(dirA, "screenshots", "README.md"),
    "NN-name.png, 1200x900, five to six files.\n",
  );
  if (appB) {
    const dirB = join(root, "repo-b", "wix", "listing");
    mkdirSync(join(dirB, "screenshots"), { recursive: true });
    writeFileSync(join(dirB, "app.json"), JSON.stringify(appB));
  }
  return dirA;
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33, 0);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function run(dir: string, extra: string[] = []): { code: number; out: string } {
  try {
    const out = execFileSync(
      process.execPath,
      [SCRIPT, "--dir", dir, ...extra],
      { encoding: "utf8" },
    );
    return { code: 0, out };
  } catch (err) {
    const failed = err as { status?: number; stdout?: string };
    return { code: failed.status ?? 1, out: String(failed.stdout ?? "") };
  }
}

describe("listing checker", () => {
  it("passes a valid listing", () => {
    const dir = fixtureRepos(validApp(), null);
    const result = run(dir);
    expect(result.code).toBe(0);
    expect(result.out).toContain("listing OK");
    expect(result.out).toContain("cross-app shared bullets: 0");
  });

  it("fails a missing URL", () => {
    const app = validApp();
    delete (app.urls as Record<string, string>).privacy;
    const dir = fixtureRepos(app, null);
    const result = run(dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("urls.privacy is required");
  });

  it("fails a non-https URL", () => {
    const dir = fixtureRepos(
      validApp({
        urls: {
          privacy: "http://example.com/privacy",
          terms: "https://example.com/terms",
          support: "https://example.com/support",
        },
      }),
      null,
    );
    const result = run(dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("urls.privacy must be an https: URL");
  });

  it("fails shared bullet keywords across ports", () => {
    const dir = fixtureRepos(
      validApp(),
      validApp({ name: "Other", features: ["Sellout export dashboards"] }),
    );
    const result = run(dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("cross-app shared bullets: 1");
    expect(result.out).toContain("sellout");
  });

  it("requires the disclaimer when features mention price law", () => {
    const dir = fixtureRepos(
      validApp({
        name: "PriceAnchor",
        tagline: "EU Omnibus lowest-price tracking.",
        features: [
          "Omnibus lowest-price history",
          "Prior-price storefront line",
          "Percent-off from prior",
          "Stale-sale guard",
          "Evidence export",
        ],
      }),
      null,
      "# Listing\n\nNo disclaimer here.\n",
    );
    const result = run(dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("must carry the disclaimer sentence");
  });

  it("enforces screenshot files only in strict mode", () => {
    const dir = fixtureRepos(
      validApp({
        features: [
          "Sellout detection from inventory events",
          "Real 301 redirects to substitutes",
          "Replacement finder over collections and titles",
          "Banner and grid for unmatched sellouts",
          "Restock restoration of redirects",
          "Manual overrides on Scale",
        ],
      }),
      null,
    );
    writeFileSync(join(dir, "screenshots", "01-small.png"), png(800, 600));
    const lenient = run(dir);
    expect(lenient.code).toBe(0);
    expect(lenient.out).toContain("screenshots present: 1");
    const strict = run(dir, ["--require-screenshots"]);
    expect(strict.code).toBe(1);
    expect(strict.out).toContain("must hold five to six PNG files");
    expect(strict.out).toContain("must be 1200x900");
  });

  it("accepts five correct screenshots in strict mode", () => {
    const dir = fixtureRepos(validApp(), null);
    for (let i = 1; i <= 5; i += 1) {
      writeFileSync(
        join(dir, "screenshots", `0${i}-view.png`),
        png(1200, 900),
      );
    }
    const result = run(dir, ["--require-screenshots"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("screenshots present: 5");
  });
});
