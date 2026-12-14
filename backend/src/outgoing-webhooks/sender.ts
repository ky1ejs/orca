import type {
  OutgoingWebhook,
  OutgoingWebhookDelivery,
  PrismaClient,
} from '../__generated__/prisma/client.js';
import { signatureHeader } from './signing.js';
import type { WebhookTransport } from './transport.js';

/**
 * Sends queued deliveries. Each round claims due deliveries by pushing their
 * next attempt past a lease, so two machines never send the same attempt and
 * a crash mid-send only delays it (docs/decisions/0020-outgoing-webhooks.md).
 */

const BATCH_SIZE = 50;
const CONCURRENCY = 10;
const LEASE_MS = 2 * 60 * 1000;
/** Waits after each failed attempt, so a delivery is tried 8 times over about 9 hours. */
export const RETRY_DELAYS_MS = [10, 30, 120, 600, 1800, 7200, 21_600].map((s) => s * 1000);
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** A webhook that has failed every delivery for this long is disabled. */
export const DISABLE_AFTER_FAILING_MS = 3 * 24 * 60 * 60 * 1000;
const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ERROR_LENGTH = 500;
const USER_AGENT = 'Orca-Webhooks/1';

export interface SenderOptions {
  signingKey: string;
  transport: WebhookTransport;
  now?: () => Date;
  /** Spreads retries by ±10%. Tests pass a fixed value. */
  random?: () => number;
}

type Outcome = 'sent' | 'retrying' | 'failed';

/** Sends every due delivery once. Returns how many reached each outcome. */
export async function sendDueWebhookDeliveries(
  prisma: PrismaClient,
  options: SenderOptions,
): Promise<Record<Outcome, number>> {
  const now = options.now?.() ?? new Date();
  const due = await prisma.outgoingWebhookDelivery.findMany({
    where: {
      status: 'PENDING',
      nextAttemptAt: { lte: now },
      webhook: { disabledAt: null, workspace: { deletedAt: null } },
    },
    orderBy: { nextAttemptAt: 'asc' },
    take: BATCH_SIZE,
    select: { id: true },
  });
  const counts: Record<Outcome, number> = { sent: 0, retrying: 0, failed: 0 };
  if (due.length === 0) return counts;

  // The WHERE is checked again under each row's lock, so a delivery that
  // another machine claimed first is skipped.
  const claimed = await prisma.outgoingWebhookDelivery.updateManyAndReturn({
    where: { id: { in: due.map((d) => d.id) }, status: 'PENDING', nextAttemptAt: { lte: now } },
    data: {
      attempts: { increment: 1 },
      lastAttemptAt: now,
      nextAttemptAt: new Date(now.getTime() + LEASE_MS),
    },
  });
  if (claimed.length === 0) return counts;

  const webhooks = await prisma.outgoingWebhook.findMany({
    where: { id: { in: [...new Set(claimed.map((d) => d.webhookId))] } },
  });
  const memberships = await prisma.workspaceMembership.findMany({
    where: { OR: webhooks.map((w) => ({ workspaceId: w.workspaceId, userId: w.createdById })) },
    select: { workspaceId: true, userId: true },
  });
  const isMember = new Set(memberships.map((m) => `${m.workspaceId}:${m.userId}`));
  const webhookById = new Map(webhooks.map((w) => [w.id, w]));

  await runWithConcurrency(claimed, CONCURRENCY, async (delivery) => {
    const webhook = webhookById.get(delivery.webhookId);
    let outcome: Outcome;
    if (!webhook || webhook.disabledAt) {
      outcome = await fail(prisma, delivery.id, 'Webhook disabled', null);
    } else if (!isMember.has(`${webhook.workspaceId}:${webhook.createdById}`)) {
      await disableWebhook(
        prisma,
        webhook.id,
        'Its creator is no longer a member of the workspace',
      );
      outcome = 'failed';
    } else {
      outcome = await attempt(prisma, options, webhook, delivery, now);
    }
    counts[outcome] += 1;
  });
  return counts;
}

async function attempt(
  prisma: PrismaClient,
  options: SenderOptions,
  webhook: OutgoingWebhook,
  delivery: OutgoingWebhookDelivery,
  now: Date,
): Promise<Outcome> {
  const timestamp = Math.floor(now.getTime() / 1000);
  let status: number | null = null;
  let error: string;
  try {
    ({ status } = await options.transport({
      url: webhook.url,
      body: delivery.payload,
      headers: {
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
        'webhook-id': delivery.id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signatureHeader(
          options.signingKey,
          webhook,
          delivery.id,
          timestamp,
          delivery.payload,
          now,
        ),
      },
    }));
    if (status >= 200 && status < 300) {
      await prisma.outgoingWebhookDelivery.update({
        where: { id: delivery.id },
        data: { status: 'SUCCEEDED', deliveredAt: now, responseStatus: status, lastError: null },
      });
      await prisma.outgoingWebhook.update({
        where: { id: webhook.id },
        data: { lastSuccessAt: now, failingSince: null },
      });
      return 'sent';
    }
    error =
      status >= 300 && status < 400
        ? `The receiver answered ${status}; webhooks don't follow redirects`
        : `The receiver answered ${status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  if (status === 410) {
    await fail(prisma, delivery.id, error, status);
    await disableWebhook(prisma, webhook.id, 'The receiver answered 410 Gone');
    return 'failed';
  }

  const failingSince = webhook.failingSince ?? now;
  if (!webhook.failingSince) {
    await prisma.outgoingWebhook.updateMany({
      where: { id: webhook.id, failingSince: null },
      data: { failingSince: now },
    });
  }
  if (now.getTime() - failingSince.getTime() >= DISABLE_AFTER_FAILING_MS) {
    await fail(prisma, delivery.id, error, status);
    await disableWebhook(prisma, webhook.id, 'Every delivery failed for 3 days');
    return 'failed';
  }
  if (delivery.attempts >= MAX_ATTEMPTS) {
    return fail(prisma, delivery.id, error, status);
  }
  const jitter = 0.9 + 0.2 * (options.random?.() ?? Math.random());
  const delay = RETRY_DELAYS_MS[delivery.attempts - 1] * jitter;
  await prisma.outgoingWebhookDelivery.update({
    where: { id: delivery.id },
    data: {
      nextAttemptAt: new Date(now.getTime() + delay),
      responseStatus: status,
      lastError: error.slice(0, MAX_ERROR_LENGTH),
    },
  });
  return 'retrying';
}

async function fail(
  prisma: PrismaClient,
  deliveryId: string,
  error: string,
  status: number | null,
): Promise<'failed'> {
  await prisma.outgoingWebhookDelivery.update({
    where: { id: deliveryId },
    data: { status: 'FAILED', responseStatus: status, lastError: error.slice(0, MAX_ERROR_LENGTH) },
  });
  return 'failed';
}

/** Stops a webhook and fails what it still had queued. */
export async function disableWebhook(
  prisma: PrismaClient,
  webhookId: string,
  reason: string,
): Promise<void> {
  await prisma.outgoingWebhook.updateMany({
    where: { id: webhookId, disabledAt: null },
    data: { disabledAt: new Date(), disabledReason: reason },
  });
  await prisma.outgoingWebhookDelivery.updateMany({
    where: { webhookId, status: 'PENDING' },
    data: { status: 'FAILED', lastError: 'Webhook disabled' },
  });
}

/** Deletes delivery records older than a week. */
export async function pruneWebhookDeliveries(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<number> {
  const { count } = await prisma.outgoingWebhookDelivery.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - DELIVERY_RETENTION_MS) } },
  });
  return count;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await work(item);
      } catch (err) {
        console.error('webhooks:send failed', err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
