import type { PrismaClient } from '../__generated__/prisma/client.js';
import type { PubSubLike } from '../context.js';
import { setWebhookConfig, type WebhookConfig } from './config.js';
import { listenForWebhookEvents } from './events.js';
import { pruneWebhookDeliveries, sendDueWebhookDeliveries } from './sender.js';
import { createHttpTransport } from './transport.js';

const SEND_INTERVAL_MS = 5_000;
/** Rounds that may run at once, each sending to different webhooks. */
const MAX_ROUNDS = 4;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Turns pubsub events into deliveries and sends them: every 5 seconds, and
 * straight away when one is queued. Up to 4 rounds run at once, each skipping
 * webhooks another is sending to, so a slow receiver holds up only itself. A
 * queue while all 4 run, or a round that sent anything, starts another when
 * one ends.
 */
export function startOutgoingWebhooks(
  prisma: PrismaClient,
  pubsub: PubSubLike,
  config: WebhookConfig,
): void {
  const transport = createHttpTransport({ allowPrivate: config.allowPrivateUrls });
  const busyWebhookIds = new Set<string>();
  let running = 0;
  let again = false;
  const round = () => {
    if (running >= MAX_ROUNDS) {
      again = true;
      return;
    }
    running += 1;
    again = false;
    sendDueWebhookDeliveries(prisma, { signingKey: config.signingKey, transport, busyWebhookIds })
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
        running -= 1;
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
