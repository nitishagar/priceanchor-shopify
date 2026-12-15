import type { WixKitConfig } from "../config";

export class WixApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WixApiError";
    this.status = status;
    this.code = code;
  }
}

export type FetchFn = typeof fetch;

export interface WixRequestOptions {
  config: WixKitConfig;
  method?: string;
  body?: unknown;
  fetchFn?: FetchFn;
  // App token, sent verbatim as the Authorization header (the @wix/sdk wire
  // behavior: no Bearer prefix).
  authToken?: string;
}

interface ErrorBody {
  error?: unknown;
  error_description?: unknown;
  message?: unknown;
}

// One JSON call to the Wix API base. Non-2xx becomes WixApiError with the
// upstream problem surfaced unchanged; transport failures carry status 0.
export async function wixRequest(
  path: string,
  opts: WixRequestOptions,
): Promise<unknown> {
  const {
    config,
    method = "POST",
    body,
    fetchFn = globalThis.fetch,
    authToken,
  } = opts;
  let res: Response;
  try {
    res = await fetchFn(`${config.apiBaseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(authToken ? { authorization: authToken } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.name : "network";
    throw new WixApiError(
      0,
      reason === "TimeoutError" ? "timeout" : "network",
      `Wix API ${method} ${path} unreachable (${reason})`,
    );
  }
  const text = await res.text();
  let data: unknown = null;
  let parseFailed = false;
  if (text !== "") {
    try {
      data = JSON.parse(text);
    } catch {
      parseFailed = true;
    }
  }
  if (res.ok) {
    if (parseFailed) {
      throw new WixApiError(
        res.status,
        "bad_response",
        `Wix API ${method} ${path} returned invalid JSON`,
      );
    }
    return data;
  }
  const obj = (typeof data === "object" && data !== null
    ? data
    : {}) as ErrorBody;
  const errCode =
    typeof obj.error === "string" ? obj.error : `http_${res.status}`;
  const detail =
    typeof obj.error_description === "string"
      ? obj.error_description
      : typeof obj.message === "string"
        ? obj.message
        : "";
  const message = `Wix API ${method} ${path} failed with ${res.status}`;
  throw new WixApiError(
    res.status,
    errCode,
    detail ? `${message}: ${errCode} ${detail}` : `${message}: ${errCode}`,
  );
}
