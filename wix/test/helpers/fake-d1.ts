// Minimal in-memory D1 stand-in for unit tests. drizzle-orm/d1 drives it
// through prepare(sql).bind(...params).raw() for selects (rows as
// column-ordered arrays, mapped positionally onto the queried fields) and
// .run() for writes, whose meta.changes the caller reads. The real SQL text
// stays assertable in both paths.
export type D1Handler = (
  sql: string,
  params: unknown[],
) => unknown[][] | Promise<unknown[][]>;

export interface FakeD1Options {
  onRun?: (
    sql: string,
    params: unknown[],
  ) => { changes: number } | Promise<{ changes: number }>;
  onBatch?: (
    statements: Array<{ sql: string; params: unknown[] }>,
  ) => void | Promise<void>;
}

interface BoundStatement {
  __sql: string;
  __params: unknown[];
}

export function createFakeD1(
  handler: D1Handler,
  opts: FakeD1Options = {},
): Env["DB"] {
  const fake = {
    prepare: (sql: string) => ({
      bind: (...params: unknown[]) => ({
        __sql: sql,
        __params: params,
        all: async () => ({
          results: await handler(sql, params),
          success: true,
          meta: {},
        }),
        raw: async () => handler(sql, params),
        first: async () => (await handler(sql, params))[0] ?? null,
        run: async () => {
          const { changes } =
            (await opts.onRun?.(sql, params)) ?? { changes: 1 };
          return { success: true, meta: { changes } };
        },
      }),
    }),
    batch: async (statements: BoundStatement[]) => {
      await opts.onBatch?.(
        statements.map((s) => ({ sql: s.__sql, params: s.__params })),
      );
      const out = [];
      for (const stmt of statements) {
        const { changes } =
          (await opts.onRun?.(stmt.__sql, stmt.__params)) ?? { changes: 1 };
        out.push({ results: [], success: true, meta: { changes } });
      }
      return out;
    },
    exec: async (): Promise<never> => {
      throw new Error("FakeD1 exec not implemented");
    },
  };
  return fake as unknown as Env["DB"];
}
