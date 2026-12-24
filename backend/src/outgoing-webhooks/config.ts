/**
 * Outgoing webhooks are on when WEBHOOK_SIGNING_KEY is set. The key derives
 * every webhook's signing secret, so no secret is stored in the database
 * (docs/decisions/0022-outgoing-webhooks.md).
 */
export interface WebhookConfig {
  /** Derives each webhook's signing secret. At least 32 characters. */
  signingKey: string;
  /**
   * Lets a webhook use http and private addresses, so tests and local
   * development can point one at localhost. Never on in production.
   */
  allowPrivateUrls: boolean;
}

const MIN_SIGNING_KEY_LENGTH = 32;

/** The config the environment sets, or null when webhooks are off. */
export function webhookConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): WebhookConfig | null {
  const signingKey = env.WEBHOOK_SIGNING_KEY?.trim();
  if (!signingKey) return null;
  if (signingKey.length < MIN_SIGNING_KEY_LENGTH) {
    // A short key turns webhooks off rather than stopping the server.
    console.error(
      `WEBHOOK_SIGNING_KEY is shorter than ${MIN_SIGNING_KEY_LENGTH} characters; webhooks are off`,
    );
    return null;
  }
  const allowPrivateUrls =
    env.WEBHOOK_ALLOW_PRIVATE_URLS === 'true' && env.NODE_ENV !== 'production';
  return { signingKey, allowPrivateUrls };
}

let configured: WebhookConfig | null = null;
let onEnqueue: () => void = () => {};

/** Sets the server's config; `kick` starts a send round when a delivery is queued. */
export function setWebhookConfig(config: WebhookConfig | null, kick: () => void = () => {}): void {
  configured = config;
  onEnqueue = kick;
}

export function getWebhookConfig(): WebhookConfig | null {
  return configured;
}

/** Tells the sender that deliveries are waiting. */
export function kickWebhookSender(): void {
  onEnqueue();
}
