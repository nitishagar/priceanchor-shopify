#!/usr/bin/env node
// Validates wix/listing material for one port: app.json shape, https URLs,
// support email, Wix Stores prerequisite, bullet count, the shared
// disclaimer sentence when features mention price law, screenshot files
// (count always reported, shape enforced only with --require-screenshots),
// and zero shared bullet keywords with sibling ports on this machine.
//
// Usage: node scripts/check-listing.mjs [--dir wix/listing] [--require-screenshots]
// Exit 0 prints "listing OK"; failures print reasons and exit 1.
import { Buffer } from "node:buffer";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIR = join(HERE, "..", "listing");

// Generic commerce/dev words that never count as shared-bullet keywords.
const STOPWORDS = new Set(
  [
    "wix",
    "stores",
    "store",
    "products",
    "product",
    "variants",
    "variant",
    "price",
    "prices",
    "pricing",
    "priced",
    "app",
    "apps",
    "dashboard",
    "storefront",
    "storefronts",
    "merchant",
    "merchants",
    "shop",
    "shops",
    "shopper",
    "shoppers",
    "automatic",
    "automatically",
    "every",
    "allows",
    "allow",
    "supports",
    "support",
    "using",
    "built",
    "shows",
    "show",
    "displays",
    "display",
    "track",
    "tracks",
    "tracking",
    "tracked",
    "history",
    "histories",
    "plan",
    "plans",
    "free",
    "paid",
    "monthly",
    "month",
    "months",
    "with",
    "from",
    "your",
    "their",
    "them",
    "they",
    "into",
    "over",
    "under",
    "when",
    "that",
    "this",
    "these",
    "those",
    "feature",
    "features",
    "management",
    "manager",
    "tools",
    "tool",
    "lines",
    "line",
    "suite",
    "suite",
    "pages",
    "page",
    "levels",
    "level",
    "based",
    "makes",
    "helps",
    "never",
    "always",
    "without",
    "within",
    "across",
    "between",
    "both",
    "each",
    "other",
    "such",
    "than",
    "then",
    "also",
    "plus",
    "your",
    "store",
  ].map((w) => w.toLowerCase()),
);

const PRICE_LAW_PATTERN =
  /omnibus|grundpreis|pangv|unit[ -]?price|prior[ -]?price|lowest[ -]?price|compare-?at/i;

const SCREENSHOT_PATTERN = /^(\d{2})-[a-z0-9-]+\.png$/;

export function keywordsOf(bullets) {
  const out = new Set();
  for (const bullet of bullets) {
    if (typeof bullet !== "string") continue;
    for (const raw of bullet.toLowerCase().split(/[^a-z]+/)) {
      if (raw.length >= 5 && !STOPWORDS.has(raw)) out.add(raw);
    }
  }
  return out;
}

export function findSharedKeywords(ownBullets, others) {
  const own = keywordsOf(ownBullets);
  const shared = new Set();
  for (const bullets of others) {
    for (const word of keywordsOf(bullets)) {
      if (own.has(word)) shared.add(word);
    }
  }
  return [...shared].sort();
}

export function mentionsPriceLaw(app) {
  const haystack = [
    app.name,
    app.tagline,
    app.description,
    ...(Array.isArray(app.features) ? app.features : []),
  ]
    .filter((v) => typeof v === "string")
    .join("\n");
  return PRICE_LAW_PATTERN.test(haystack);
}

export function pngSize(buf) {
  if (buf.length < 33) return null;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(signature)) return null;
  if (buf.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function readDisclaimer(kitDisclaimerPath) {
  const src = readFileSync(kitDisclaimerPath, "utf8");
  const match = /DISCLAIMER\s*=\s*"([^"]+)"/.exec(src);
  if (!match?.[1]) throw new Error("kit disclaimer const not found");
  return match[1];
}

export function validateAppJson(app, { dir, disclaimer, siblingFeatures }) {
  const errors = [];
  for (const field of ["name", "tagline", "description", "category"]) {
    if (typeof app[field] !== "string" || app[field].trim() === "") {
      errors.push(`${field} must be a non-empty string`);
    }
  }
  const prereq = app.prerequisites;
  const prereqOk = Array.isArray(prereq)
    ? prereq.some((p) => typeof p === "string" && p.includes("Wix Stores"))
    : typeof prereq === "string" && prereq.includes("Wix Stores");
  if (!prereqOk) errors.push('prerequisites must include "Wix Stores"');
  if (!Array.isArray(app.features) || app.features.length < 5 || app.features.length > 10) {
    errors.push("features must list five to ten bullets");
  } else if (app.features.some((b) => typeof b !== "string" || b.trim() === "")) {
    errors.push("every feature bullet must be a non-empty string");
  }
  const urls = app.urls;
  if (typeof urls !== "object" || urls === null || Array.isArray(urls)) {
    errors.push("urls must be an object");
  } else {
    for (const [key, value] of Object.entries(urls)) {
      if (typeof value !== "string" || !value.startsWith("https://")) {
        errors.push(`urls.${key} must be an https: URL`);
      }
    }
    for (const key of ["privacy", "terms", "support"]) {
      if (typeof urls[key] !== "string" || urls[key].trim() === "") {
        errors.push(`urls.${key} is required`);
      }
    }
  }
  if (
    typeof app.supportEmail !== "string" ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(app.supportEmail)
  ) {
    errors.push("supportEmail must be present");
  }
  if (mentionsPriceLaw(app)) {
    const listingPath = join(dir, "LISTING.md");
    if (!existsSync(listingPath)) {
      errors.push("LISTING.md is required");
    } else if (!readFileSync(listingPath, "utf8").includes(disclaimer)) {
      errors.push("LISTING.md must carry the disclaimer sentence");
    }
  }
  const shared = findSharedKeywords(
    Array.isArray(app.features) ? app.features : [],
    siblingFeatures,
  );
  return { errors, shared };
}

export function checkScreenshots(dir, { required }) {
  const shotsDir = join(dir, "screenshots");
  if (!existsSync(shotsDir)) return { count: 0, errors: ["screenshots/ is missing"] };
  const files = readdirSync(shotsDir).filter((f) => {
    try {
      return statSync(join(shotsDir, f)).isFile() && f !== "README.md";
    } catch {
      return false;
    }
  });
  const pngs = files.filter((f) => f.endsWith(".png"));
  if (!required) return { count: pngs.length, errors: [] };
  const errors = [];
  if (pngs.length < 5 || pngs.length > 6) {
    errors.push(`screenshots/ must hold five to six PNG files (found ${pngs.length})`);
  }
  for (const file of pngs) {
    if (!SCREENSHOT_PATTERN.test(file)) {
      errors.push(`${file} must match NN-name.png`);
      continue;
    }
    const size = pngSize(readFileSync(join(shotsDir, file)));
    if (!size) {
      errors.push(`${file} is not a readable PNG`);
    } else if (size.width !== 1200 || size.height !== 900) {
      errors.push(`${file} must be 1200x900 (found ${size.width}x${size.height})`);
    }
  }
  for (const file of files) {
    if (!file.endsWith(".png")) errors.push(`${file} is not a PNG file`);
  }
  return { count: pngs.length, errors };
}

export function findSiblingFeatures(listingDir) {
  // listingDir is <repo>/wix/listing; siblings live at ../../../*/wix/listing.
  const learnRoot = resolve(listingDir, "..", "..", "..");
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(learnRoot, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = join(learnRoot, entry.name, "wix", "listing", "app.json");
    if (resolve(candidate) === resolve(join(listingDir, "app.json"))) continue;
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, "utf8"));
      if (Array.isArray(parsed.features)) out.push(parsed.features);
    } catch {
      // A sibling's broken file is that port's L1 failure, not ours.
    }
  }
  return out;
}

function main(argv) {
  let dir = DEFAULT_DIR;
  let required = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--dir" && argv[i + 1]) {
      dir = resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === "--require-screenshots") {
      required = true;
    }
  }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const errors = [];
  let app = null;
  try {
    app = JSON.parse(readFileSync(join(dir, "app.json"), "utf8"));
  } catch {
    errors.push("app.json is missing or invalid JSON");
  }
  let disclaimer = "";
  try {
    disclaimer = readDisclaimer(join(HERE, "..", "kit", "src", "dashboard", "disclaimer.ts"));
  } catch {
    errors.push("kit disclaimer const is unreadable");
  }
  let shared = [];
  if (app && disclaimer) {
    const result = validateAppJson(app, {
      dir,
      disclaimer,
      siblingFeatures: findSiblingFeatures(dir),
    });
    errors.push(...result.errors);
    shared = result.shared;
  }
  const shots = checkScreenshots(dir, { required });
  errors.push(...shots.errors);
  if (shared.length > 0) {
    errors.push(`cross-app shared bullets: ${shared.length} (${shared.join(", ")})`);
  }
  if (errors.length > 0) {
    for (const error of errors) console.log(`listing FAIL: ${error}`);
    process.exit(1);
  }
  console.log("listing OK");
  console.log(`screenshots present: ${shots.count}`);
  console.log("cross-app shared bullets: 0");
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (invoked === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
