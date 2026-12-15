// Reads the Wix instance token from the dashboard iframe URL (?instance=...).
// Held in memory only: never persisted anywhere.
export function readInstance(): string | null {
  if (typeof window === "undefined") return null;
  const instance = new URLSearchParams(window.location.search).get("instance");
  return instance && instance !== "" ? instance : null;
}
