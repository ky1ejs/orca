import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { writeChange, writeChanges } from './changes.js';
import { createPrismaClient } from './db/create-prisma-client.js';
import { enqueueChanges } from './outgoing-webhooks/events.js';
import { setWebhookConfig } from './outgoing-webhooks/config.js';
import { withChangeFeed, withTransactions } from './test-support/transactions.js';

const CONFIG = { signingKey: 'k'.repeat(32), allowPrivateUrls: false };
const INITIATIVE = {
  id: 'i1',
  name: 'Ship it',
  description: null,
  workspaceId: 'ws1',
  archivedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

afterEach(() => setWebhookConfig(null));

describe('writeChanges', () => {
  it('announces changes and starts a send only after the transaction commits', async () => {
    const order: string[] = [];
    const tx = withChangeFeed({
      outgoingWebhook: {
        findMany: vi.fn().mockResolvedValue([{ id: 'w1', workspace: { slug: 'orca' } }]),
      },
      outgoingWebhookDelivery: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'w1' }]),
    });
    const prisma = {
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => {
        const result = await work(tx);
        order.push('commit');
        return result;
      }),
    };
    const pubsub = { publish: vi.fn(() => order.push('publish')) };
    setWebhookConfig(CONFIG, () => order.push('kick'));

    await writeChange({ prisma, pubsub } as never, 'initiativeChanged', async () => INITIATIVE);

    expect(tx.outgoingWebhookDelivery.createMany).toHaveBeenCalledTimes(1);
    expect(pubsub.publish).toHaveBeenCalledWith('initiativeChanged', INITIATIVE);
    expect(order).toEqual(['commit', 'publish', 'kick']);
  });

  it('announces nothing and starts no send when the transaction fails', async () => {
    const kick = vi.fn();
    setWebhookConfig(CONFIG, kick);
    const prisma = withTransactions({});
    const pubsub = { publish: vi.fn() };

    await expect(
      writeChanges({ prisma, pubsub } as never, async (_tx, emit) => {
        emit('initiativeChanged', INITIATIVE);
        throw new Error('constraint failed');
      }),
    ).rejects.toThrow('constraint failed');

    expect(pubsub.publish).not.toHaveBeenCalled();
    expect(kick).not.toHaveBeenCalled();
  });

  it('starts no send when no webhook subscribes', async () => {
    const kick = vi.fn();
    setWebhookConfig(CONFIG, kick);
    const prisma = withTransactions({
      outgoingWebhook: { findMany: vi.fn().mockResolvedValue([]) },
      outgoingWebhookDelivery: { createMany: vi.fn() },
    });
    const pubsub = { publish: vi.fn() };

    await writeChange({ prisma, pubsub } as never, 'initiativeChanged', async () => INITIATIVE);

    expect(pubsub.publish).toHaveBeenCalledTimes(1);
    expect(kick).not.toHaveBeenCalled();
  });
});

// Against Postgres: a change and its webhook deliveries commit together or not at all.
describe('writeChanges in Postgres', () => {
  const prisma = createPrismaClient();
  const suffix = randomBytes(6).toString('hex');
  let workspaceId = '';
  let userId = '';
  let initiativeId = '';
  let webhookId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `outbox-${suffix}@orca.local`, passwordHash: 'x', name: 'Outbox' },
    });
    userId = user.id;
    const workspace = await prisma.workspace.create({
      data: {
        name: 'Outbox',
        slug: `outbox-${suffix}`,
        createdById: user.id,
        memberships: { create: { userId: user.id, role: 'OWNER' } },
      },
    });
    workspaceId = workspace.id;
    initiativeId = (await prisma.initiative.create({ data: { name: 'Before', workspaceId } })).id;
    webhookId = (
      await prisma.outgoingWebhook.create({
        data: {
          workspaceId,
          createdById: user.id,
          url: 'https://example.com/hook',
          events: ['INITIATIVE_CHANGED'],
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.outgoingWebhook.deleteMany({ where: { workspaceId } });
    await prisma.initiative.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  afterEach(() => prisma.outgoingWebhookDelivery.deleteMany({ where: { webhookId } }));

  const rename = (name: string) => (tx: Parameters<Parameters<typeof writeChanges>[1]>[0]) =>
    tx.initiative.update({ where: { id: initiativeId }, data: { name } });

  it('keeps the delivery of a change that committed, even if the server dies right after', async () => {
    setWebhookConfig(CONFIG);
    // A publish that throws stands in for the process dying once the transaction commits.
    const pubsub = {
      publish: vi.fn(() => {
        throw new Error('server died');
      }),
      subscribe: vi.fn(),
    };

    await expect(
      writeChange({ prisma, pubsub }, 'initiativeChanged', rename('After')),
    ).rejects.toThrow('server died');

    const initiative = await prisma.initiative.findUniqueOrThrow({ where: { id: initiativeId } });
    expect(initiative.name).toBe('After');
    const deliveries = await prisma.outgoingWebhookDelivery.findMany({ where: { webhookId } });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ eventType: 'initiative.changed', status: 'PENDING' });
    expect(JSON.parse(deliveries[0].payload).data).toMatchObject({ id: initiativeId });
  });

  const doomedWebhook = () =>
    prisma.outgoingWebhook.create({
      data: {
        workspaceId,
        createdById: userId,
        url: 'https://example.com/doomed',
        events: ['INITIATIVE_CHANGED'],
      },
    });

  /**
   * Queues a rename's deliveries with `race` run between enqueueChanges'
   * webhook lookup and its insert, as another request deleting a webhook.
   */
  const queueRacing = (race: () => Promise<void>) =>
    prisma.$transaction(async (tx) => {
      const initiative = await rename('Raced')(tx);
      const racing = {
        outgoingWebhook: {
          findMany: async (args: Parameters<typeof tx.outgoingWebhook.findMany>[0]) => {
            const found = await tx.outgoingWebhook.findMany(args);
            await race();
            return found;
          },
        },
        outgoingWebhookDelivery: tx.outgoingWebhookDelivery,
        $queryRaw: tx.$queryRaw.bind(tx),
      };
      return enqueueChanges(racing as never, [{ topic: 'initiativeChanged', event: initiative }]);
    });

  it('keeps the change when a webhook was deleted after the lookup', async () => {
    setWebhookConfig(CONFIG);
    const doomed = await doomedWebhook();

    const queued = await queueRacing(async () => {
      await prisma.outgoingWebhook.delete({ where: { id: doomed.id } });
    });

    expect(queued).toBe(1);
    const initiative = await prisma.initiative.findUniqueOrThrow({ where: { id: initiativeId } });
    expect(initiative.name).toBe('Raced');
    expect(await prisma.outgoingWebhookDelivery.count({ where: { webhookId } })).toBe(1);
  });

  it('waits for a deletion under way and then skips that webhook', async () => {
    setWebhookConfig(CONFIG);
    const doomed = await doomedWebhook();
    let deletion: Promise<unknown> = Promise.resolve();

    // The deletion holds its row lock, uncommitted, past the moment the lock
    // is asked for. A plain SELECT would still see the row, and the insert
    // would then fail its foreign key when the deletion commits.
    const queued = await queueRacing(async () => {
      let deleted = () => {};
      const rowLocked = new Promise<void>((resolve) => (deleted = resolve));
      deletion = prisma.$transaction(async (other) => {
        await other.outgoingWebhook.delete({ where: { id: doomed.id } });
        deleted();
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      await rowLocked;
    });
    await deletion;

    expect(queued).toBe(1);
    expect(await prisma.outgoingWebhook.count({ where: { id: doomed.id } })).toBe(0);
    expect(await prisma.outgoingWebhookDelivery.count({ where: { webhookId } })).toBe(1);
  });

  it('leaves neither the change nor a delivery when the transaction fails after the change', async () => {
    setWebhookConfig(CONFIG);
    const pubsub = { publish: vi.fn(), subscribe: vi.fn() };

    await expect(
      writeChanges({ prisma, pubsub }, async (tx, emit) => {
        emit('initiativeChanged', await rename('Rolled back')(tx));
        throw new Error('later write failed');
      }),
    ).rejects.toThrow('later write failed');

    const initiative = await prisma.initiative.findUniqueOrThrow({ where: { id: initiativeId } });
    expect(initiative.name).not.toBe('Rolled back');
    expect(await prisma.outgoingWebhookDelivery.count({ where: { webhookId } })).toBe(0);
    expect(pubsub.publish).not.toHaveBeenCalled();
  });
});
