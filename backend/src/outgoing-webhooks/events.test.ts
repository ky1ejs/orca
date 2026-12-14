import { createPubSub } from 'graphql-yoga';
import { describe, expect, it, vi } from 'vitest';
import { setWebhookConfig } from './config.js';
import { enqueueEvent, eventBody, listenForWebhookEvents, taskData } from './events.js';

const NOW = new Date('2026-12-14T10:00:00Z');

describe('enqueueEvent', () => {
  it('queues one delivery per subscribed webhook whose creator is still a member', async () => {
    const kick = vi.fn();
    setWebhookConfig({ signingKey: 'k'.repeat(32), allowPrivateUrls: false }, kick);
    const prisma = {
      outgoingWebhook: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'w1', workspace: { slug: 'orca' } },
          { id: 'w2', workspace: { slug: 'orca' } },
        ]),
      },
      outgoingWebhookDelivery: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    const count = await enqueueEvent(prisma as never, 'ws1', 'COMMENT_ADDED', { id: 'c1' });
    expect(count).toBe(2);
    expect(prisma.outgoingWebhook.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'ws1',
          events: { has: 'COMMENT_ADDED' },
          disabledAt: null,
          workspace: { deletedAt: null },
          createdBy: { memberships: { some: { workspaceId: 'ws1' } } },
        },
      }),
    );
    const [{ data }] = prisma.outgoingWebhookDelivery.createMany.mock.calls[0];
    expect(data.map((d: { webhookId: string }) => d.webhookId)).toEqual(['w1', 'w2']);
    expect(data[0]).toMatchObject({ eventType: 'comment.added' });
    expect(JSON.parse(data[0].payload)).toMatchObject({
      type: 'comment.added',
      data: { id: 'c1' },
    });
    expect(kick).toHaveBeenCalledOnce();
    setWebhookConfig(null);
  });

  it('queues nothing when no webhook subscribes', async () => {
    const prisma = {
      outgoingWebhook: { findMany: vi.fn().mockResolvedValue([]) },
      outgoingWebhookDelivery: { createMany: vi.fn() },
    };
    expect(await enqueueEvent(prisma as never, 'ws1', 'TASK_CHANGED', {})).toBe(0);
    expect(prisma.outgoingWebhookDelivery.createMany).not.toHaveBeenCalled();
  });
});

describe('payloads', () => {
  it('carry ids and state, never titles or descriptions', () => {
    const task = {
      id: 't1',
      displayId: 'ORCA-1',
      title: 'Secret plan',
      description: 'details',
      workspaceId: 'ws1',
      projectId: null,
      parentId: null,
      status: 'TODO',
      priority: 'NONE',
      assigneeId: null,
      isExternal: false,
      archivedAt: null,
      updatedAt: NOW,
    };
    const body = eventBody('task.changed', taskData(task as never), NOW);
    expect(JSON.parse(body)).toEqual({
      type: 'task.changed',
      timestamp: NOW.toISOString(),
      data: {
        id: 't1',
        displayId: 'ORCA-1',
        workspaceId: 'ws1',
        projectId: null,
        parentId: null,
        status: 'TODO',
        priority: 'NONE',
        assigneeId: null,
        isExternal: false,
        archivedAt: null,
        updatedAt: NOW.toISOString(),
      },
    });
  });
});

describe('listenForWebhookEvents', () => {
  it('queues the matching event for each pubsub topic', async () => {
    const prisma = {
      outgoingWebhook: {
        findMany: vi.fn().mockResolvedValue([{ id: 'w1', workspace: { slug: 'orca' } }]),
      },
      outgoingWebhookDelivery: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const bus = createPubSub() as typeof import('../pubsub.js').pubsub;
    listenForWebhookEvents(prisma as never, bus);
    // Let each subscription start before publishing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const entity = { id: 'x1', workspaceId: 'ws1', number: 7 };
    bus.publish('taskChanged', entity as never);
    bus.publish('taskDeleted', entity as never);
    bus.publish('projectChanged', entity as never);
    bus.publish('initiativeChanged', entity as never);
    bus.publish('decisionChanged', entity as never);
    bus.publish('commentAdded', entity as never);
    await vi.waitFor(() =>
      expect(prisma.outgoingWebhookDelivery.createMany).toHaveBeenCalledTimes(6),
    );
    const sent = prisma.outgoingWebhookDelivery.createMany.mock.calls.map(
      ([{ data }]) => (data as { eventType: string }[])[0].eventType,
    );
    expect(sent.sort()).toEqual([
      'comment.added',
      'decision.changed',
      'initiative.changed',
      'project.changed',
      'task.changed',
      'task.deleted',
    ]);
  });
});
