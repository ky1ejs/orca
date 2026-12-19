import type { Prisma, PrismaClient } from './__generated__/prisma/client.js';
import { recordChanges } from './change-feed/record.js';
import type { PubSubLike } from './context.js';
import { kickWebhookSender } from './outgoing-webhooks/config.js';
import { enqueueChanges, type Change } from './outgoing-webhooks/events.js';
import type { ChangeTopics } from './pubsub.js';

/** Records a change inside writeChanges' transaction. */
export type EmitChange = <K extends keyof ChangeTopics>(
  topic: K,
  ...event: ChangeTopics[K]
) => void;

/**
 * Makes a change and announces it. `work` writes with `tx` and calls `emit`
 * for each row it changes. Before the transaction commits, the changes' webhook
 * deliveries are queued in it, so a change that commits always has its
 * deliveries, even if the machine dies straight after (an outbox; decision
 * 0022), and the changes are recorded in their workspaces' change feeds
 * (decision 0024). Once it commits, the changes go to live subscriptions and the webhook
 * sender is told to send. A failed transaction announces nothing.
 */
export async function writeChanges<T>(
  deps: { prisma: PrismaClient; pubsub: PubSubLike },
  work: (tx: Prisma.TransactionClient, emit: EmitChange) => Promise<T>,
): Promise<T> {
  const changes: Change[] = [];
  let queued = 0;
  const result = await deps.prisma.$transaction(async (tx) => {
    const emit: EmitChange = (topic, ...event) => {
      changes.push({ topic, event: event[0] } as Change);
    };
    const done = await work(tx, emit);
    queued = await enqueueChanges(tx, changes);
    // Last, so the feed's head is the last lock taken (change-feed/record.ts).
    await recordChanges(tx, changes);
    return done;
  });
  for (const { topic, event } of changes) {
    deps.pubsub.publish(topic, ...([event] as ChangeTopics[typeof topic]));
  }
  if (queued > 0) kickWebhookSender();
  return result;
}

/** writeChanges for one write whose result is the changed row. */
export function writeChange<K extends keyof ChangeTopics>(
  deps: { prisma: PrismaClient; pubsub: PubSubLike },
  topic: K,
  write: (tx: Prisma.TransactionClient) => Promise<ChangeTopics[K][0]>,
): Promise<ChangeTopics[K][0]> {
  return writeChanges(deps, async (tx, emit) => {
    const row = await write(tx);
    emit(topic, ...([row] as ChangeTopics[K]));
    return row;
  });
}
