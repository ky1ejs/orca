import type { PrismaClient } from '../__generated__/prisma/client.js';
import type { PubSubLike } from '../context.js';
import { setWebhookConfig, type WebhookConfig } from './config.js';
import { listenForWebhookEvents } from './events.js';
import { pruneWebhookDeliveries, sendDueWebhookDeliveries } from './sender.js';
import { createHttpTransport } from './transport.js';

const SEND_INTERVAL_MS = 5_000;
/** Webhooks a machine sends to at once, up to 4 requests each. */
const MAX_BUSY_WEBHOOKS = 100;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Turns pubsub events into deliveries and sends them: every 5 seconds, and
 * straight away when one is queued or a webhook's sends finish. One round
 * claims at a time; once it has claimed, the next can start while its sends
 * run, so a slow receiver holds up only its own deliveries.
 */
export function startOutgoingWebhooks(
  prisma: PrismaClient,
  pubsub: PubSubLike,
  config: WebhookConfig,
): void {
  const transport = createHttpTransport({ allowPrivate: config.allowPrivateUrls });
  const busyWebhookIds = new Set<string>();
  let claiming = false;
  let again = false;
  const round = () => {
    if (claiming) {
      again = true;
      return;
    }
    claiming = true;
    again = false;
    let claimed = false;
    const doneClaiming = () => {
      if (claimed) return;
      claimed = true;
      claiming = false;
      if (again) round();
    };
    sendDueWebhookDeliveries(prisma, {
      signingKey: config.signingKey,
      transport,
      busyWebhookIds,
      maxBusyWebhooks: MAX_BUSY_WEBHOOKS,
      // More may be due than one round takes, so start the next straight away.
      onClaimed: () => {
        doneClaiming();
        round();
      },
    })
      .then(({ sent, retrying, failed }) => {
        if (sent + retrying + failed > 0) {
          console.log(`webhooks: sent ${sent}, retrying ${retrying}, failed ${failed}`);
          // Each round takes a few deliveries per webhook, so keep going until
          // nothing is due. What was just tried waits for its next attempt.
          round();
        }
      })
      .catch((err) => console.error('webhooks: send round failed', err))
      .finally(doneClaiming);
  };

  setWebhookConfig(config, round);
  listenForWebhookEvents(prisma, pubsub);
  setInterval(round, SEND_INTERVAL_MS).unref();

  const prune = () => {
    pruneWebhookDeliveries(prisma)
      .then((count) => {
        if (count > 0) console.log(`Pruned ${count} old webhook delivery records`);
      })
      .catch((err) => console.error('webhooks: prune failed', err));
  };
  prune();
  setInterval(prune, PRUNE_INTERVAL_MS).unref();
}
