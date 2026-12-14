import { createHmac } from 'node:crypto';

/**
 * Signatures follow the Standard Webhooks spec (https://www.standardwebhooks.com),
 * so receivers can verify them with its libraries: `v1,` and the base64
 * HMAC-SHA256 of `${id}.${timestamp}.${body}`, keyed with the secret's bytes.
 */

const SECRET_PREFIX = 'whsec_';

/**
 * A webhook's signing secret for one version. Derived from the server's
 * signing key, so rotating a secret is a version bump and nothing secret is
 * stored.
 */
export function deriveSigningSecret(signingKey: string, webhookId: string, version: number) {
  const bytes = createHmac('sha256', signingKey)
    .update(`orca-webhook:${webhookId}:${version}`)
    .digest();
  return SECRET_PREFIX + bytes.toString('base64');
}

function secretBytes(secret: string): Buffer {
  return Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
}

/** One `v1,<signature>` entry for the given secret. */
export function signPayload(secret: string, id: string, timestamp: number, body: string): string {
  const signature = createHmac('sha256', secretBytes(secret))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64');
  return `v1,${signature}`;
}

/**
 * The webhook-signature header: one entry for the current secret and, while a
 * rotation's grace period lasts, one for the previous secret, space-separated
 * as the spec allows.
 */
export function signatureHeader(
  signingKey: string,
  webhook: { id: string; secretVersion: number; previousSecretExpiresAt: Date | null },
  deliveryId: string,
  timestamp: number,
  body: string,
  now: Date = new Date(),
): string {
  const versions = [webhook.secretVersion];
  if (
    webhook.secretVersion > 1 &&
    webhook.previousSecretExpiresAt &&
    webhook.previousSecretExpiresAt > now
  ) {
    versions.push(webhook.secretVersion - 1);
  }
  return versions
    .map((version) =>
      signPayload(
        deriveSigningSecret(signingKey, webhook.id, version),
        deliveryId,
        timestamp,
        body,
      ),
    )
    .join(' ');
}
