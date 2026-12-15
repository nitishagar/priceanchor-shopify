// Local-runtime integration harness: `wrangler dev --local` with a
// temp-persisted D1, driven from a vitest globalSetup. Shared verbatim with
// the ports: the project root is found by walking up to wrangler.jsonc, so
// the identical file works here and under wix/kit/.
import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  startFakeWix,
  TEST_APP_ID,
  TEST_APP_SECRET,
  TEST_CRON_SECRET,
  TEST_WIX_PLANS,
} from "./fake-wix";
import { generateTestKeyPair } from "./keys";

const execFileAsync = promisify(execFile);

// Strip // line comments outside string literals so wrangler.jsonc parses as
// JSON. Block comments are not supported; do not use them in wrangler.jsonc.
export function stripJsonc(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

export function readWranglerJson(root: string): { d1Name: string } {
  const raw = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  const parsed = JSON.parse(stripJsonc(raw)) as {
    d1_databases?: Array<{ database_name?: string }>;
  };
  const d1Name = parsed.d1_databases?.[0]?.database_name;
  if (!d1Name) {
    throw new Error("wrangler.jsonc has no d1_databases[0].database_name");
  }
  return { d1Name };
}

function findRoot(startDir: string): string {
  let dir = startDir;
  while (true) {
    if (existsSync(join(dir, "wrangler.jsonc"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`wrangler.jsonc not found above ${startDir}`);
    }
    dir = parent;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function wranglerEnv(): NodeJS.ProcessEnv {
  return { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
}

// Base URL of the local Worker booted by the globalSetup below.
export function kitBase(): string {
  const base = process.env.KIT_BASE;
  if (!base) {
    throw new Error("KIT_BASE is not set (integration globalSetup did not run)");
  }
  return base;
}

// Base URL of the fake Wix server: tests drive its /__test/* endpoints
// (request log, failure injection) directly over HTTP.
export function fakeWixBase(): string {
  const base = process.env.KIT_FAKE_WIX_URL;
  if (!base) {
    throw new Error(
      "KIT_FAKE_WIX_URL is not set (integration globalSetup did not run)",
    );
  }
  return base;
}

// Read D1 back through the wrangler CLI against the local persisted dir.
// Each call takes seconds: at most one per test file.
export async function d1Execute<T = Record<string, unknown>>(
  sql: string,
): Promise<T[]> {
  const persist = process.env.KIT_PERSIST;
  if (!persist) {
    throw new Error("KIT_PERSIST is not set (integration globalSetup did not run)");
  }
  const root = process.cwd();
  const { d1Name } = readWranglerJson(root);
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      join(root, "node_modules", "wrangler", "bin", "wrangler.js"),
      "d1",
      "execute",
      d1Name,
      "--local",
      "--persist-to",
      persist,
      "--json",
      "--command",
      sql,
    ],
    { cwd: root, env: wranglerEnv() },
  );
  const parsed = JSON.parse(stdout) as Array<{ results?: T[] }>;
  return parsed[0]?.results ?? [];
}

export default async function wranglerDevGlobalSetup(): Promise<
  () => Promise<void>
> {
  const root = findRoot(dirname(fileURLToPath(import.meta.url)));
  const wranglerBin = join(root, "node_modules", "wrangler", "bin", "wrangler.js");
  const env = wranglerEnv();
  const persistDir = mkdtempSync(join(tmpdir(), "wix-kit-d1-"));
  const port = await freePort();
  const inspectorPort = await freePort();
  const fakeWix = await startFakeWix();
  const { publicKeyPem, privateKeyPem } = generateTestKeyPair();

  if (existsSync(join(root, "migrations"))) {
    const { d1Name } = readWranglerJson(root);
    await execFileAsync(
      process.execPath,
      [
        wranglerBin,
        "d1",
        "migrations",
        "apply",
        d1Name,
        "--local",
        "--persist-to",
        persistDir,
      ],
      { cwd: root, env },
    );
  }

  let output = "";
  const child: ChildProcess = execFile(
    process.execPath,
    [
      wranglerBin,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      persistDir,
      "--var",
      `WIX_APP_ID:${TEST_APP_ID}`,
      "--var",
      `WIX_APP_SECRET:${TEST_APP_SECRET}`,
      "--var",
      `WIX_PUBLIC_KEY:${publicKeyPem}`,
      "--var",
      `CRON_SECRET:${TEST_CRON_SECRET}`,
      "--var",
      `WIX_PLANS:${TEST_WIX_PLANS}`,
      "--var",
      `WIX_API_BASE_URL:${fakeWix.url}`,
      "--show-interactive-dev-session=false",
    ],
    { cwd: root, env },
  );
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  let ready = false;
  let earlyExit: number | null = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      earlyExit = child.exitCode;
      break;
    }
    try {
      const res = await fetch(`${base}/__health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (earlyExit !== null || !ready) {
    if (child.exitCode === null) child.kill("SIGTERM");
    await fakeWix.stop().catch(() => undefined);
    rmSync(persistDir, { recursive: true, force: true });
    throw new Error(
      earlyExit !== null
        ? `wrangler dev exited early (code ${earlyExit}):\n${output}`
        : `wrangler dev did not become ready in 90s:\n${output}`,
    );
  }

  process.env.KIT_BASE = base;
  process.env.KIT_PERSIST = persistDir;
  process.env.KIT_TEST_PRIVATE_KEY = privateKeyPem;
  process.env.KIT_FAKE_WIX_URL = fakeWix.url;

  return async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => child.once("exit", () => resolve()));
    }
    await fakeWix.stop();
    rmSync(persistDir, { recursive: true, force: true });
  };
}
