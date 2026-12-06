import type { Context, Next } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import { loadConfig } from "./config";
import type { KitDb } from "./db/client";
import { jobs } from "./db/schema";

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return new Uint8Array(digest);
}

// Constant-time secret comparison: both sides are hashed first so the loop
// always runs over 32 bytes and length differences leak nothing.
export async function secretsEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i += 1) {
    diff |= (ha[i] ?? 0) ^ (hb[i] ?? 0);
  }
  return diff === 0;
}

// Guards scheduled entry points with the shared CRON_SECRET: 503 when the
// secret is unset, 401 on mismatch. Comparison is constant-time.
export function requireCron() {
  return async (
    c: Context<{ Bindings: Env }>,
    next: Next,
  ): Promise<Response | void> => {
    let config;
    try {
      config = loadConfig(c.env);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    if (!config.cronSecret) return c.json({ error: "unavailable" }, 503);
    const header = c.req.header("authorization") ?? "";
    const provided = header.toLowerCase().startsWith("bearer ")
      ? header.slice(7).trim()
      : header.trim();
    if (!provided || !(await secretsEqual(provided, config.cronSecret))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  };
}

export interface JobLockOptions {
  ttlMs?: number;
  now?: () => Date;
}

// Runs fn under a named job lock: exactly one winner proceeds, the rest get
// null. The lock releases in a finally on every exit path, guarded by our
// own stamp so a slow run never clears a lock someone else took over; a
// stale lock (older than the TTL) can be taken over, so a crashed run never
// blocks the next one.
export async function withJobLock<T>(
  db: KitDb,
  name: string,
  fn: () => Promise<T>,
  opts: JobLockOptions = {},
): Promise<T | null> {
  const ttlMs = opts.ttlMs ?? 10 * 60 * 1000;
  const now = opts.now?.() ?? new Date();
  const stamp = now.toISOString();
  const existing = await db
    .select()
    .from(jobs)
    .where(eq(jobs.name, name))
    .limit(1);
  const current = existing[0]?.lockedAt ?? null;
  const parsed = current === null ? NaN : Date.parse(current);
  const stale =
    current === null ||
    Number.isNaN(parsed) ||
    parsed <= now.getTime() - ttlMs;
  if (!stale) return null;
  if (existing.length === 0) {
    try {
      await db
        .insert(jobs)
        .values({ name, lockedAt: stamp, lastRunAt: null, runCount: 0 })
        .run();
    } catch {
      return null; // lost the insert race
    }
  } else {
    const taken = await db
      .update(jobs)
      .set({ lockedAt: stamp })
      .where(
        and(
          eq(jobs.name, name),
          current === null
            ? isNull(jobs.lockedAt)
            : eq(jobs.lockedAt, current),
        ),
      )
      .run();
    if ((taken.meta?.changes ?? 0) === 0) return null; // lost the race
  }
  try {
    return await fn();
  } finally {
    try {
      await db
        .update(jobs)
        .set({
          lockedAt: null,
          lastRunAt: stamp,
          runCount: sql`${jobs.runCount} + 1`,
        })
        .where(and(eq(jobs.name, name), eq(jobs.lockedAt, stamp)))
        .run();
    } catch {
      console.error(`wix-app-kit: releasing job lock ${name} failed`);
    }
  }
}
