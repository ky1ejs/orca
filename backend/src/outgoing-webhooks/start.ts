import type { PrismaClient } from '../__generated__/prisma/client.js';
import type { PubSubLike } from '../context.js';
import { setWebhookConfig, type WebhookConfig } from './config.js';
import { listenForWebhookEvents } from './events.js';
import { pruneWebhookDeliveries, sendDueWebhookDeliveries } from './sender.js';
import { createHttpTransport } from './transport.js';

const SEND_INTERVAL_MS = 5_000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Turns pubsub events into deliveries and sends them: every 5 seconds, and
 * straight away when one is queued. Rounds never overlap; a queue during a
 * round, or a round that sent anything, starts another when it ends.
 */
export function startOutgoingWebhooks(
  prisma: PrismaClient,
  pubsub: PubSubLike,
  config: WebhookConfig,
): void {
  const transport = createHttpTransport({ allowPrivate: config.allowPrivateUrls });
  let sending = false;
  let again = false;
  const round = () => {
    if (sending) {
      again = true;
      return;
    }
    sending = true;
    again = false;
    sendDueWebhookDeliveries(prisma, { signingKey: config.signingKey, transport })
      .then(({ sent, retrying, failed }) => {
        if (sent + retrying + failed > 0) {
          console.log(`webhooks: sent ${sent}, retrying ${retrying}, failed ${failed}`);
          // Each round takes a few deliveries per webhook, so keep going until
          // nothing is due. What was just tried waits for its next attempt.
          again = true;
        }
      })
      .catch((err) => console.error('webhooks: send round failed', err))
      .finally(() => {
        sending = false;
        if (again) round();
      });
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
