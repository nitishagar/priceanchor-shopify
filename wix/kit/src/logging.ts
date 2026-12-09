const SENSITIVE_KEY = /token|secret/i;

function isSensitiveKey(key: string): boolean {
  return key.toLowerCase() === "authorization" || SENSITIVE_KEY.test(key);
}

// Deep-clones a value for logging with secret-bearing keys replaced. Matches
// token/secret substrings (access_token, appSecret, …) plus authorization;
// circular references cannot recurse forever; class instances pass through
// untouched so Dates and errors keep their shape.
export function redact<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]" as T;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen)) as T;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? "[redacted]" : redact(entry, seen);
  }
  return out as T;
}
