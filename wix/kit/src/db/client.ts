import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";

export type KitDb = DrizzleD1Database<typeof schema>;

export function createDb(d1: Env["DB"]): KitDb {
  return drizzle(d1, { schema });
}
