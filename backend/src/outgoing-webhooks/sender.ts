import type {
  OutgoingWebhook,
  OutgoingWebhookDelivery,
  Prisma,
  PrismaClient,
} from '../__generated__/prisma/client.js';
import { kickWebhookSender } from './config.js';
import { signatureHeader } from './signing.js';
import type { WebhookTransport } from './transport.js';

/**
 * Sends queued deliveries. Each round claims due deliveries by pushing their
 * next attempt past a lease, so two machines never send the same attempt and
 * a crash mid-send only delays it (docs/decisions/0022-outgoing-webhooks.md).
 */

/**
 * Each round takes the webhooks with the oldest due deliveries and up to a few
 * deliveries from each, then sends them all at once. Rounds' sends overlap: a
 * round skips webhooks another round is still sending to, and each webhook is
 * freed when its own sends finish, so slow receivers hold up only their own
 * deliveries until more than `maxBusyWebhooks` are slow at once.
 */
const WEBHOOKS_PER_ROUND = 25;
const DELIVERIES_PER_WEBHOOK = 4;
const LEASE_MS = 2 * 60 * 1000;
/** Waits after each failed attempt, so a delivery is tried 8 times over about 9 hours. */
export const RETRY_DELAYS_MS = [10, 30, 120, 600, 1800, 7200, 21_600].map((s) => s * 1000);
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/**
 * A webhook is disabled when Orca gives up on a delivery this long after it
 * first gave up on one, with nothing succeeding in between.
 */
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
  /**
   * Webhooks that rounds on this machine are sending to. A round skips them,
   * adds its own, and removes each one when that webhook's sends are done.
   */
  busyWebhookIds?: Set<string>;
  /** The most webhooks to send to at once. A round takes only what's left. */
  maxBusyWebhooks?: number;
  /** Called once the round has claimed its deliveries, before it sends them. */
  onClaimed?: () => void;
}

type Outcome = 'sent' | 'retrying' | 'failed';

/** Sends every due delivery once. Returns how many reached each outcome. */
export async function sendDueWebhookDeliveries(
  prisma: PrismaClient,
  options: SenderOptions,
): Promise<Record<Outcome, number>> {
  const now = options.now?.() ?? new Date();
  const dueWhere: Prisma.OutgoingWebhookDeliveryWhereInput = {
    status: 'PENDING',
    nextAttemptAt: { lte: now },
    webhook: { disabledAt: null, workspace: { deletedAt: null } },
  };
  const busy = options.busyWebhookIds ?? new Set<string>();
  const room = Math.min(WEBHOOKS_PER_ROUND, (options.maxBusyWebhooks ?? Infinity) - busy.size);
  if (room <= 0) return { sent: 0, retrying: 0, failed: 0 };
  const grouped = await prisma.outgoingWebhookDelivery.groupBy({
    by: ['webhookId'],
    where: busy.size > 0 ? { ...dueWhere, webhookId: { notIn: [...busy] } } : dueWhere,
    _min: { nextAttemptAt: true },
    orderBy: { _min: { nextAttemptAt: 'asc' } },
    take: room,
  });
  // Another round may have taken one of these while the query ran.
  const dueWebhooks = grouped.filter(({ webhookId }) => !busy.has(webhookId));
  const owned = new Set(dueWebhooks.map((w) => w.webhookId));
  for (const id of owned) busy.add(id);
  // Frees a webhook as soon as its own sends finish, so a slow receiver in the
  // same round doesn't hold it, and starts a round for what it has left.
  const release = (webhookId: string) => {
    if (!owned.delete(webhookId)) return;
    busy.delete(webhookId);
    kickWebhookSender();
  };
  try {
    return await sendToWebhooks(prisma, options, now, dueWhere, dueWebhooks, release);
  } finally {
    for (const id of owned) busy.delete(id);
  }
}

async function sendToWebhooks(
  prisma: PrismaClient,
  options: SenderOptions,
  now: Date,
  dueWhere: Prisma.OutgoingWebhookDeliveryWhereInput,
  dueWebhooks: { webhookId: string }[],
  release: (webhookId: string) => void,
): Promise<Record<Outcome, number>> {
  const due = (
    await Promise.all(
      dueWebhooks.map(({ webhookId }) =>
        prisma.outgoingWebhookDelivery.findMany({
          where: { ...dueWhere, webhookId },
          orderBy: { nextAttemptAt: 'asc' },
          take: DELIVERIES_PER_WEBHOOK,
          select: { id: true },
        }),
      ),
    )
  ).flat();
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
  options.onClaimed?.();

  const webhooks = await prisma.outgoingWebhook.findMany({
    where: { id: { in: [...new Set(claimed.map((d) => d.webhookId))] } },
  });
  const memberships = await prisma.workspaceMembership.findMany({
    where: { OR: webhooks.map((w) => ({ workspaceId: w.workspaceId, userId: w.createdById })) },
    select: { workspaceId: true, userId: true },
  });
  const isMember = new Set(memberships.map((m) => `${m.workspaceId}:${m.userId}`));
  const webhookById = new Map(webhooks.map((w) => [w.id, w]));

  const claimedByWebhook = new Map<string, OutgoingWebhookDelivery[]>();
  for (const d of claimed) {
    claimedByWebhook.set(d.webhookId, [...(claimedByWebhook.get(d.webhookId) ?? []), d]);
  }
  const sendOne = async (delivery: OutgoingWebhookDelivery) => {
    try {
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
    } catch (err) {
      console.error('webhooks:send failed', err);
    }
  };
  await Promise.all(
    [...claimedByWebhook].map(async ([webhookId, deliveries]) => {
      await Promise.all(deliveries.map(sendOne));
      release(webhookId);
    }),
  );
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

  if (delivery.attempts >= MAX_ATTEMPTS) {
    await fail(prisma, delivery.id, error, status);
    await recordGivingUp(prisma, webhook.id, now);
    return 'failed';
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

/**
 * Marks the webhook failing the first time Orca gives up on one of its
 * deliveries, and disables it when it gave up on one 3 days ago with no
 * success since. Both read the stored row, not this round's copy, so a success
 * earlier in the round counts.
 */
async function recordGivingUp(prisma: PrismaClient, webhookId: string, now: Date): Promise<void> {
  await prisma.outgoingWebhook.updateMany({
    where: { id: webhookId, failingSince: null },
    data: { failingSince: now },
  });
  await disableWebhook(prisma, webhookId, 'Deliveries kept failing for 3 days', {
    failingSince: { lte: new Date(now.getTime() - DISABLE_AFTER_FAILING_MS) },
  });
}

/**
 * Stops a webhook and fails what it still had queued. `onlyIf` adds conditions
 * the stored webhook must meet; nothing changes when it doesn't.
 */
export async function disableWebhook(
  prisma: PrismaClient,
  webhookId: string,
  reason: string,
  onlyIf: Prisma.OutgoingWebhookWhereInput = {},
): Promise<void> {
  const { count } = await prisma.outgoingWebhook.updateMany({
    where: { ...onlyIf, id: webhookId, disabledAt: null },
    data: { disabledAt: new Date(), disabledReason: reason },
  });
  if (count === 0) return;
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
