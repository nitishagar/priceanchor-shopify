#!/usr/bin/env node
// Copies wix/pages/*.html into public/ so the privacy, support and terms
// URLs live on the app's own domain. Runs from the prebuild chain.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGES = join(HERE, "..", "pages");
const PUBLIC = join(HERE, "..", "public");

if (!existsSync(PAGES)) {
  console.error("copy-pages: wix/pages/ is missing");
  process.exit(1);
}
mkdirSync(PUBLIC, { recursive: true });
for (const page of ["privacy.html", "support.html", "terms.html"]) {
  cpSync(join(PAGES, page), join(PUBLIC, page));
}
console.log("copy-pages: privacy/support/terms copied to public/");
