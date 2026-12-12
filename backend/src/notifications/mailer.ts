/** One plain-text email. Orca sends no HTML, so task titles need no escaping. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Resend sends one email per key within 24 hours, so a retried send can't arrive twice. */
  idempotencyKey?: string;
}

/** Sends email. Production uses Resend; tests pass a fake. */
export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

const RESEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10_000;

/**
 * Sends through Resend's HTTP API. `from` must be on a domain verified in the
 * Resend account, such as `Orca <orca@mail.example.com>`.
 */
export function createResendMailer(apiKey: string, from: string): Mailer {
  return {
    async send({ to, subject, text, idempotencyKey }) {
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
        },
        body: JSON.stringify({ from, to: [to], subject, text }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!res.ok) {
        // Resend's error body names the problem (unverified domain, bad key) and
        // never echoes the key, so it is safe to log.
        const body = await res.text().catch(() => '');
        throw new Error(`Resend refused the email: ${res.status} ${body.slice(0, 300)}`);
      }
    },
  };
}

/**
 * The mailer the environment configures, or null when email is off. Both
 * RESEND_API_KEY and EMAIL_FROM must be set.
 */
export function mailerFromEnv(
  env: Record<string, string | undefined> = process.env,
): Mailer | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;
  return createResendMailer(apiKey, from);
}

let configuredMailer: Mailer | null = null;

export function setMailer(mailer: Mailer | null): void {
  configuredMailer = mailer;
}

export function getMailer(): Mailer | null {
  return configuredMailer;
}
