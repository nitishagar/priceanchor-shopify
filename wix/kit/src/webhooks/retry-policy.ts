// Pure retry, ordering and sweep-selection policy. attempts counts FAILED
// runs: a row fails into attempts+1 and dies at the cap, so every event gets
// up to FAILED_ATTEMPT_CAP runs before it is parked as dead.
export type WebhookAction =
  | "process"
  | "skipDuplicate"
  | "skipStale"
  | "retry"
  | "dead";

export interface RetryInput {
  status: string;
  attempts: number;
  eventTime: string | undefined;
  receivedAt: string;
  installKnown: boolean;
}

export const FAILED_ATTEMPT_CAP = 5;
const SWEEP_PENDING_AFTER_MS = 60_000;

export function decideWebhookAction(
  input: RetryInput,
  lastEntityEventTime: string | null,
): WebhookAction {
  // Unknown installs are never processed; dispatch persists them as ignored.
  if (!input.installKnown) return "skipDuplicate";
  if (
    input.status === "done" ||
    input.status === "dead" ||
    input.status === "ignored"
  ) {
    return "skipDuplicate";
  }
  if (
    input.eventTime !== undefined &&
    lastEntityEventTime !== null &&
    input.eventTime <= lastEntityEventTime
  ) {
    return "skipStale";
  }
  if (input.status === "failed") {
    return input.attempts < FAILED_ATTEMPT_CAP ? "retry" : "dead";
  }
  if (input.status === "pending") return "process";
  return "skipDuplicate";
}

// Sweep eligibility: failed rows of any age, plus pending rows old enough
// that no waitUntil task can still own them. Young pendings are left alone.
export function isSweepCandidate(
  row: { status: string; receivedAt: string },
  now: Date = new Date(),
): boolean {
  if (row.status === "failed") return true;
  if (row.status !== "pending") return false;
  return (
    Date.parse(row.receivedAt) <= now.getTime() - SWEEP_PENDING_AFTER_MS
  );
}
