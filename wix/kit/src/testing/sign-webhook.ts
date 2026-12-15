import { importPKCS8, SignJWT } from "jose";
import { TEST_APP_ID } from "./fake-wix";

export interface TestEnvelope {
  eventType: string;
  instanceId?: string;
  data: unknown;
  identity?: unknown;
}

// Signs a webhook body exactly as Wix does: an RS256 JWT whose data claim is
// the envelope, whose envelope data is the event object, both JSON strings.
export async function signWebhookEvent(
  envelope: TestEnvelope,
  privateKeyPem: string,
  opts: { nowSec?: number } = {},
): Promise<string> {
  const key = await importPKCS8(privateKeyPem, "RS256");
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  return new SignJWT({
    data: JSON.stringify({
      eventType: envelope.eventType,
      instanceId: envelope.instanceId,
      data: JSON.stringify(envelope.data),
      identity: JSON.stringify(
        envelope.identity ?? { identityType: "APP", appId: TEST_APP_ID },
      ),
    }),
    iat: now,
    exp: now + 300,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .sign(key);
}
