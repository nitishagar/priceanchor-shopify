#!/usr/bin/env node
// Guards the Shopify app on the wix-port branch: runs the root vitest suite
// and fails when any test fails or is skipped, or when the passed count is
// below wix/shopify-baseline.json. Run from the repo root.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const baseline = JSON.parse(
  readFileSync(join(HERE, "..", "shopify-baseline.json"), "utf8"),
);

const stripAnsi = (text) =>
  text.replace(
    // eslint-disable-next-line no-control-regex
    /\x1b\[[0-9;]*m/g,
    "",
  );

const run = spawnSync("npx", ["vitest", "run"], {
  cwd: ROOT,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  maxBuffer: 64 * 1024 * 1024,
});
const output = stripAnsi(
  [run.stdout, run.stderr].filter(Boolean).join("\n"),
);
if (run.status !== 0) {
  console.error(output || run.error?.message);
  console.error("Shopify baseline FAIL: vitest exited non-zero");
  process.exit(1);
}

const filesMatch = output.match(/Test Files\s+(\d+)\s+passed\s+\((\d+)\)/);
const testsMatch = output.match(
  /Tests\s+(?:(\d+)\s+failed,\s*)?(?:(\d+)\s+skipped,\s*)?(\d+)\s+passed\s+\((\d+)\)/,
);
if (!filesMatch || !testsMatch) {
  console.error(output);
  console.error("Shopify baseline FAIL: could not parse the vitest summary");
  process.exit(1);
}
const files = Number(filesMatch[1]);
const failed = Number(testsMatch[1] ?? 0);
const skipped = Number(testsMatch[2] ?? 0);
const passed = Number(testsMatch[3]);
if (failed > 0 || skipped > 0) {
  console.error(`Shopify baseline FAIL: ${failed} failed, ${skipped} skipped`);
  process.exit(1);
}
if (files < baseline.files || passed < baseline.tests) {
  console.error(
    `Shopify baseline FAIL: ${files} files, ${passed} tests ` +
      `(baseline: ${baseline.files} files, ${baseline.tests} tests)`,
  );
  process.exit(1);
}
console.log(`Shopify baseline OK: ${files} files, ${passed} tests`);
