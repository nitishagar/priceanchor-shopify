import type { Context, Next } from "hono";
import { loadConfig, WixKitConfigError } from "../config";
import { createDb } from "../db/client";
import { loadActiveInstall } from "../db/installs";
import type { InstallRow } from "../db/schema";
import { TokenRejectedError, validateToken } from "../wix/token-info";

export type GuardRole = "dashboard" | "storefront";

export interface WixAppVariables {
  install: InstallRow;
  role: GuardRole;
}

type GuardContext = Context<{ Bindings: Env; Variables: WixAppVariables }>;

function bearerToken(header: string | undefined): string {
  if (!header) return "";
  return header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : header.trim();
}

// Proves the caller is a Wix app instance of our app before any data is read
// or written: the token goes to Token Info, the install must exist and be
// active. Anything unproven is refused without detail; upstream failures
// answer 503 so callers can tell "bad token" from "try again".
export function requireInstall(role: GuardRole) {
  return async (c: GuardContext, next: Next): Promise<Response | void> => {
    const token = bearerToken(c.req.header("authorization"));
    if (!token) return c.json({ error: "unauthorized" }, 401);
    let config;
    try {
      config = loadConfig(c.env);
    } catch (err) {
      if (err instanceof WixKitConfigError) {
        console.error(
          `wix-app-kit: invalid worker configuration (${err.variable})`,
        );
        return c.json({ error: "internal" }, 500);
      }
      throw err;
    }
    let info;
    try {
      info = await validateToken(token, { config });
    } catch (err) {
      if (err instanceof TokenRejectedError) {
        return c.json({ error: "unauthorized" }, 401);
      }
      console.error("wix-app-kit: token-info upstream failure");
      return c.json({ error: "unavailable" }, 503);
    }
    let install;
    try {
      install = await loadActiveInstall(createDb(c.env.DB), {
        instanceId: info.instanceId,
        siteId: info.siteId,
      });
    } catch {
      console.error("wix-app-kit: install lookup failed");
      return c.json({ error: "internal" }, 500);
    }
    if (!install) return c.json({ error: "unauthorized" }, 401);
    c.set("install", install);
    c.set("role", role);
    await next();
  };
}
