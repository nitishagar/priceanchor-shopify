import { readInstance } from "./instance";

export class MissingInstanceError extends Error {
  constructor() {
    super(
      "No Wix instance token: open this page from your Wix site dashboard, not directly.",
    );
    this.name = "MissingInstanceError";
  }
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export type DashboardFetch = typeof fetch;

async function request<T>(
  path: string,
  init: RequestInit | undefined,
  fetchFn: DashboardFetch,
): Promise<T> {
  const instance = readInstance();
  if (!instance) throw new MissingInstanceError();
  const headers = new Headers(init?.headers ?? {});
  headers.set("content-type", "application/json");
  headers.set("authorization", `Bearer ${instance}`);
  const res = await fetchFn(path, { ...init, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const code = (data as { error?: unknown } | null)?.error;
    throw new ApiError(
      res.status,
      typeof code === "string"
        ? `request failed with ${res.status}: ${code}`
        : `request failed with ${res.status}`,
    );
  }
  return data as T;
}

export function apiGet<T>(
  path: string,
  opts?: { fetchFn?: DashboardFetch },
): Promise<T> {
  return request<T>(path, { method: "GET" }, opts?.fetchFn ?? globalThis.fetch);
}

export function apiPost<T>(
  path: string,
  body: unknown,
  opts?: { fetchFn?: DashboardFetch },
): Promise<T> {
  return request<T>(
    path,
    { method: "POST", body: JSON.stringify(body) },
    opts?.fetchFn ?? globalThis.fetch,
  );
}
