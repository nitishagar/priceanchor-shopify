import { importSPKI, jwtVerify, type JWTPayload } from "jose";

export const MAX_WEBHOOK_BODY_BYTES = 524_288;

export class WebhookTooLargeError extends Error {
  constructor() {
    super("webhook body exceeds 512 KB");
    this.name = "WebhookTooLargeError";
  }
}

export type WebhookVerifyReason = "expired" | "invalid";

export class WebhookVerifyError extends Error {
  readonly reason: WebhookVerifyReason;
  constructor(reason: WebhookVerifyReason) {
    super("webhook signature invalid");
    this.name = "WebhookVerifyError";
    this.reason = reason;
  }
}

// Verifies a Wix webhook body (an RS256 JWT) against the app public key with
// the algorithm pinned and expiry enforced. Bodies over 512 KB are refused
// before any crypto, bounding parse cost.
export async function verifyWebhookToken(
  body: string,
  publicKeyPem: string,
): Promise<JWTPayload> {
  if (new TextEncoder().encode(body).length > MAX_WEBHOOK_BODY_BYTES) {
    throw new WebhookTooLargeError();
  }
  let key;
  try {
    key = await importSPKI(publicKeyPem, "RS256");
  } catch {
    throw new WebhookVerifyError("invalid");
  }
  try {
    const { payload } = await jwtVerify(body, key, { algorithms: ["RS256"] });
    return payload;
  } catch (err) {
    if (
      err !== null &&
      typeof err === "object" &&
      (err as { code?: unknown }).code === "ERR_JWT_EXPIRED"
    ) {
      throw new WebhookVerifyError("expired");
    }
    throw new WebhookVerifyError("invalid");
  }
}
