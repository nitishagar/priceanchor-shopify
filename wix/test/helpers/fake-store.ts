// In-memory row store behind FakeD1 for tests that need multi-statement
// behavior (capture runs, plan checks, sync walks). Copied from the kit's
// test helper (not vendored) and extended with the port tables,
// AUTOINCREMENT id emulation for snapshots, and COUNT(*) answers. Rows are
// plain objects keyed by column name; the store answers point lookups and
// applies INSERT/UPDATE/DELETE for the statement shapes drizzle emits,
// throwing loudly on anything else so a drizzle SQL change fails the tests
// instead of silently passing.
import { createFakeD1 } from "./fake-d1";

export const INSTALL_COLUMNS = [
  "instance_id",
  "site_id",
  "app_id",
  "status",
  "plan",
  "renews",
  "plan_updated_at",
  "site_url",
  "site_locale",
  "settings_json",
  "installed_at",
  "updated_at",
] as const;

export type Row = Record<string, unknown>;

export interface FakeStore {
  db: Env["DB"];
  queries: Array<{ sql: string; params: unknown[] }>;
  events: Map<string, Row>;
  installs: Map<string, Row>;
  jobs: Map<string, Row>;
  tracked: Map<string, Row>;
  snapshots: Map<string, Row>;
  sync: Map<string, Row>;
  hits: Map<string, Row>;
}

function toArray(row: Row, columns: readonly string[]): unknown[] {
  return columns.map((c) => row[c] ?? null);
}

function parseInsertColumns(sql: string): string[] {
  const match = /insert into "\w+" \(([^)]+)\)/i.exec(sql);
  if (!match?.[1]) throw new Error(`FakeStore: cannot parse INSERT: ${sql}`);
  return [...match[1].matchAll(/"(\w+)"/g)].map((m) => m[1] as string);
}

function parseInsertValues(sql: string, params: unknown[]): unknown[] {
  const afterValues = sql.split(/values /i)[1] ?? "";
  const valuesPart = (afterValues.split(/ on conflict/i)[0] ?? "").trim();
  const inner = valuesPart.replace(/^\((.*)\)\s*;?\s*$/s, "$1");
  const out: unknown[] = [];
  let consumed = 0;
  for (const token of inner.split(",")) {
    const trimmed = token.trim();
    if (trimmed === "?") {
      out.push(params[consumed]);
      consumed += 1;
    } else if (trimmed.toLowerCase() === "null") {
      out.push(null);
    } else {
      throw new Error(`FakeStore: unsupported INSERT value: ${trimmed}`);
    }
  }
  return out;
}

function parseSetColumns(sql: string): string[] {
  const match = /set (.+?) where /i.exec(sql);
  if (!match?.[1]) throw new Error(`FakeStore: cannot parse SET: ${sql}`);
  return [...match[1].matchAll(/"(\w+)" = \?/g)].map((m) => m[1] as string);
}

function parseWhereEquals(sql: string): string[] {
  const where = sql.split(/ where /i)[1] ?? "";
  return [...where.matchAll(/"(\w+)" = \?/g)].map((m) => m[1] as string);
}

function parseSelectColumns(sql: string): string[] {
  const match = /select (.+?) from /is.exec(sql);
  if (!match?.[1]) throw new Error(`FakeStore: cannot parse SELECT: ${sql}`);
  return match[1].split(",").map((item) => {
    if (item.includes("(")) {
      throw new Error(`FakeStore: unsupported SELECT item: ${item}`);
    }
    const cols = [...item.matchAll(/"(\w+)"/g)].map((m) => m[1] as string);
    const col = cols[cols.length - 1];
    if (!col) throw new Error(`FakeStore: cannot parse SELECT item: ${item}`);
    return col;
  });
}

export function installRow(
  overrides: Partial<Row> = {},
  appId = "test-app-id",
): Row {
  return {
    instance_id: "inst-1",
    site_id: "site-1",
    app_id: appId,
    status: "active",
    plan: "free",
    renews: 1,
    plan_updated_at: "2026-01-01T00:00:00.000Z",
    site_url: null,
    site_locale: null,
    settings_json: "{}",
    installed_at: "2026-12-06T00:00:00.000Z",
    updated_at: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

export function webhookEventRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "event-row-1",
    instance_id: "inst-1",
    event_type: "test.ping",
    entity_id: "entity-1",
    event_time: "2026-12-06T00:00:00.000Z",
    event_id: "wix-event-1",
    status: "pending",
    attempts: 0,
    last_error: null,
    payload_json: "{}",
    received_at: "2026-12-06T00:00:00.000Z",
    updated_at: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

export function installRowArray(overrides: Partial<Row> = {}): unknown[] {
  return toArray(installRow(overrides), INSTALL_COLUMNS);
}

export function jobRow(overrides: Partial<Row> = {}): Row {
  return {
    name: "webhook-sweep",
    locked_at: null,
    last_run_at: null,
    run_count: 0,
    ...overrides,
  };
}

export function trackedProductRow(overrides: Partial<Row> = {}): Row {
  return {
    instance_id: "inst-1",
    product_id: "prod-1",
    title: "Example product",
    slug: "example-product",
    currency: "USD",
    first_seen_at: "2026-11-01T00:00:00.000Z",
    last_event_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

export function priceSnapshotRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 1,
    instance_id: "inst-1",
    product_id: "prod-1",
    variant_id: "var-1",
    price_minor: 1999,
    compare_at_minor: null,
    captured_at: "2026-11-01T00:00:00.000Z",
    source: "webhook",
    ...overrides,
  };
}

export function syncStateRow(overrides: Partial<Row> = {}): Row {
  return {
    instance_id: "inst-1",
    product_cursor: null,
    bootstrap_done: 0,
    updated_at: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

export function storefrontHitRow(overrides: Partial<Row> = {}): Row {
  return {
    instance_id: "inst-1",
    day: "2026-12-06",
    count: 1,
    ...overrides,
  };
}

export function createFakeStore(initial: {
  events?: Row[];
  installs?: Row[];
  jobs?: Row[];
  tracked?: Row[];
  snapshots?: Row[];
  sync?: Row[];
  hits?: Row[];
} = {}): FakeStore {
  let snapshotSeq = 0;
  const keyFor = (table: string, row: Row): string => {
    if (table === "tracked_products") {
      return `${String(row.instance_id)} ${String(row.product_id)}`;
    }
    if (table === "storefront_hits") {
      return `${String(row.instance_id)} ${String(row.day)}`;
    }
    if (table === "price_snapshots") {
      if (row.id === undefined || row.id === null) {
        snapshotSeq += 1;
        row.id = snapshotSeq;
      }
      return String(row.id);
    }
    return String(row.id ?? row.instance_id ?? row.name);
  };
  const seed = (table: string, rows: Row[]): Map<string, Row> =>
    new Map(
      rows.map((r) => {
        const row = { ...r };
        return [keyFor(table, row), row] as const;
      }),
    );
  const events = seed(
    "webhook_events",
    initial.events ?? [],
  );
  const installs = seed("installs", initial.installs ?? []);
  const jobs = seed("jobs", initial.jobs ?? []);
  const tracked = seed("tracked_products", initial.tracked ?? []);
  const snapshots = seed("price_snapshots", initial.snapshots ?? []);
  const sync = seed("sync_state", initial.sync ?? []);
  const hits = seed("storefront_hits", initial.hits ?? []);
  // Seeded snapshot ids advance the AUTOINCREMENT emulation past them.
  for (const row of snapshots.values()) {
    if (typeof row.id === "number" && row.id > snapshotSeq) {
      snapshotSeq = row.id;
    }
  }
  const queries: FakeStore["queries"] = [];
  const tables: Record<string, Map<string, Row>> = {
    webhook_events: events,
    installs,
    jobs,
    tracked_products: tracked,
    price_snapshots: snapshots,
    sync_state: sync,
    storefront_hits: hits,
  };

  function tableOf(sql: string): { name: string; map: Map<string, Row> } {
    for (const [name, map] of Object.entries(tables)) {
      if (sql.includes(`"${name}"`)) return { name, map };
    }
    throw new Error(`FakeStore: unknown table in: ${sql}`);
  }

  const handler = (sql: string, params: unknown[]): unknown[][] => {
    queries.push({ sql, params });
    const lowered = sql.toLowerCase();
    if (!lowered.startsWith("select")) {
      throw new Error(`FakeStore: handler only answers SELECT: ${sql}`);
    }
    const { map } = tableOf(sql);
    const selectList = /select (.+?) from /is.exec(sql)?.[1] ?? "";
    const isCount = /count\(\s*\*\s*\)/i.test(selectList);
    const projection = isCount ? [] : parseSelectColumns(sql);
    // OR scans return every row and let the code under test filter (this is
    // also how the sweep's candidate scan is exercised).
    if (/\bor\b/i.test(sql)) {
      const all = [...map.values()].map((r) => toArray(r, projection));
      return isCount ? [[all.length]] : all;
    }
    const conditions = parseWhereEquals(sql);
    let rows = [...map.values()];
    if (conditions.length > 0) {
      rows = rows.filter((row) =>
        conditions.every((col, i) => row[col] === params[i]),
      );
    }
    if (isCount) return [[rows.length]];
    const orderMatches = [...sql.matchAll(/"(\w+)" (desc|asc)/gi)];
    if (orderMatches.length > 0) {
      const keys = orderMatches.map((m) => ({
        col: m[1] as string,
        dir: m[2] === "desc" ? -1 : 1,
      }));
      rows.sort((a, b) => {
        for (const { col, dir } of keys) {
          const left = a[col];
          const right = b[col];
          // Numbers compare numerically (ids past 9 mis-order as strings);
          // ISO-8601 timestamps compare correctly as strings.
          const cmp =
            typeof left === "number" && typeof right === "number"
              ? left - right
              : String(left ?? "") < String(right ?? "")
                ? -1
                : String(left ?? "") > String(right ?? "")
                  ? 1
                  : 0;
          if (cmp !== 0) return cmp * dir;
        }
        return 0;
      });
    }
    if (/limit \?/i.test(sql)) {
      rows = rows.slice(0, Number(params[params.length - 1]));
    }
    return rows.map((r) => toArray(r, projection));
  };

  const onRun = (sql: string, params: unknown[]): { changes: number } => {
    queries.push({ sql, params });
    const lowered = sql.toLowerCase().trim();
    if (/^(begin|commit|rollback|savepoint|release)\b/.test(lowered)) {
      return { changes: 0 };
    }
    const { name, map } = tableOf(sql);
    if (lowered.startsWith("insert")) {
      const columns = parseInsertColumns(sql);
      const values = parseInsertValues(sql, params);
      const row: Row = {};
      columns.forEach((col, i) => {
        row[col] = values[i];
      });
      const key = keyFor(name, row);
      // Emulates the webhook_events.event_id unique index alongside the PK.
      const eventIdDupe =
        sql.includes('"webhook_events"') &&
        row.event_id != null &&
        [...map.values()].some((r) => r.event_id === row.event_id);
      // Emulates the price_snapshots unique index (the AUTOINCREMENT id
      // alone would mask a re-insert of the same observation).
      const snapshotDupe =
        name === "price_snapshots" &&
        [...map.values()].some(
          (r) =>
            r.instance_id === row.instance_id &&
            r.product_id === row.product_id &&
            r.variant_id === row.variant_id &&
            r.captured_at === row.captured_at &&
            r.price_minor === row.price_minor,
        );
      const updatePart = sql.split(/do update set /i)[1];
      if (sql.includes("on conflict") && map.has(key) && updatePart) {
        const setCols = [...updatePart.matchAll(/"(\w+)" = \?/g)].map(
          (m) => m[1] as string,
        );
        const setVals = params.slice(params.length - setCols.length);
        const existing = map.get(key) as Row;
        setCols.forEach((col, i) => {
          existing[col] = setVals[i];
        });
        // Counter upserts arrive as an expression; emulate the increment.
        if (/"count" = .*\+ 1/.test(updatePart)) {
          existing.count = (existing.count as number) + 1;
        }
        return { changes: 1 };
      }
      if (
        sql.includes("on conflict") &&
        (map.has(key) || eventIdDupe || snapshotDupe)
      ) {
        return { changes: 0 };
      }
      if (map.has(key) || eventIdDupe || snapshotDupe) {
        throw new Error(`FakeStore: duplicate key ${key}`);
      }
      map.set(key, row);
      return { changes: 1 };
    }
    if (lowered.startsWith("update")) {
      const setCols = parseSetColumns(sql);
      const where = sql.split(/ where /i)[1] ?? "";
      const eqCols = [...where.matchAll(/"(\w+)" = \?/g)].map(
        (m) => m[1] as string,
      );
      const nullCols = [...where.matchAll(/"(\w+)" is null/gi)].map(
        (m) => m[1] as string,
      );
      const setVals = params.slice(0, setCols.length);
      const whereVals = params.slice(setCols.length);
      let changes = 0;
      for (const row of map.values()) {
        const matches =
          eqCols.every((col, i) => row[col] === whereVals[i]) &&
          nullCols.every((col) => row[col] === null);
        if (!matches) continue;
        setCols.forEach((col, i) => {
          row[col] = setVals[i];
        });
        // run_count + 1 arrives as an expression; emulate the increment.
        if (sql.includes("run_count") && sql.includes("+ 1")) {
          row.run_count = (row.run_count as number) + 1;
        }
        changes += 1;
      }
      return { changes };
    }
    if (lowered.startsWith("delete")) {
      const where = sql.split(/ where /i)[1] ?? "";
      // Prune shape: status IN (?, ?) AND updated_at < ?.
      if (/"status" in \(\?, \?\)/i.test(where)) {
        if (!/"updated_at" < \?/i.test(where)) {
          throw new Error(`FakeStore: unsupported DELETE: ${sql}`);
        }
        const [first, second, cutoff] = params as [unknown, unknown, string];
        let changes = 0;
        for (const [key, row] of [...map.entries()]) {
          if (
            (row.status === first || row.status === second) &&
            typeof row.updated_at === "string" &&
            row.updated_at < cutoff
          ) {
            map.delete(key);
            changes += 1;
          }
        }
        return { changes };
      }
      // Plain equality shape: col = ? [AND ...].
      const eqCols = [...where.matchAll(/"(\w+)" = \?/g)].map(
        (m) => m[1] as string,
      );
      if (eqCols.length === 0) {
        throw new Error(`FakeStore: unsupported DELETE: ${sql}`);
      }
      let changes = 0;
      for (const [key, row] of [...map.entries()]) {
        if (eqCols.every((col, i) => row[col] === params[i])) {
          map.delete(key);
          changes += 1;
        }
      }
      return { changes };
    }
    throw new Error(`FakeStore: unsupported write: ${sql}`);
  };

  return {
    db: createFakeD1(handler, { onRun }),
    queries,
    events,
    installs,
    jobs,
    tracked,
    snapshots,
    sync,
    hits,
  };
}
