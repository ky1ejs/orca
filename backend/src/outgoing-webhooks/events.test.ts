import { afterEach, describe, expect, it, vi } from 'vitest';
import { setWebhookConfig } from './config.js';
import { enqueueChanges, eventBody, taskData } from './events.js';

afterEach(() => setWebhookConfig(null));

const NOW = new Date('2026-12-14T10:00:00Z');

const CONFIG = { signingKey: 'k'.repeat(32), allowPrivateUrls: false };

const mockDb = (webhooks = [{ id: 'w1', workspace: { slug: 'orca' } }]) => ({
  outgoingWebhook: { findMany: vi.fn().mockResolvedValue(webhooks) },
  decision: {
    findUniqueOrThrow: vi.fn().mockResolvedValue({
      blockedTasks: [{ id: 't1', displayId: 'ORCA-1' }],
      blockedProjects: [{ id: 'p1' }],
    }),
  },
  outgoingWebhookDelivery: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
  // The lock finds every webhook the lookup did unless a test says otherwise.
  $queryRaw: vi.fn().mockResolvedValue(webhooks.map(({ id }) => ({ id }))),
});

const comment = (id: string, workspaceId = 'ws1') =>
  ({ id, workspaceId, body: 'hi', createdAt: NOW }) as never;

describe('enqueueChanges', () => {
  it('queues one delivery per subscribed webhook whose creator is still a member', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb([
      { id: 'w1', workspace: { slug: 'orca' } },
      { id: 'w2', workspace: { slug: 'orca' } },
    ]);
    const count = await enqueueChanges(
      db as never,
      [{ topic: 'commentAdded', event: comment('c1') }],
      NOW,
    );
    expect(count).toBe(2);
    expect(db.outgoingWebhook.findMany).toHaveBeenCalledWith(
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
    const [{ data }] = db.outgoingWebhookDelivery.createMany.mock.calls[0];
    expect(data.map((d: { webhookId: string }) => d.webhookId)).toEqual(['w1', 'w2']);
    expect(data[0]).toMatchObject({ eventType: 'comment.added' });
    expect(JSON.parse(data[0].payload)).toMatchObject({
      type: 'comment.added',
      data: { id: 'c1' },
    });
  });

  it('queues nothing when no webhook subscribes', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb([]);
    expect(
      await enqueueChanges(db as never, [{ topic: 'commentAdded', event: comment('c1') }]),
    ).toBe(0);
    expect(db.outgoingWebhookDelivery.createMany).not.toHaveBeenCalled();
  });

  it('drops a webhook deleted between the lookup and the insert', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb([
      { id: 'w1', workspace: { slug: 'orca' } },
      { id: 'w2', workspace: { slug: 'orca' } },
    ]);
    db.$queryRaw.mockResolvedValue([{ id: 'w2' }]);
    expect(
      await enqueueChanges(db as never, [{ topic: 'commentAdded', event: comment('c1') }]),
    ).toBe(1);
    const [{ data }] = db.outgoingWebhookDelivery.createMany.mock.calls[0];
    expect(data.map((d: { webhookId: string }) => d.webhookId)).toEqual(['w2']);
  });

  it('inserts nothing when every webhook was deleted meanwhile', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb();
    db.$queryRaw.mockResolvedValue([]);
    expect(
      await enqueueChanges(db as never, [{ topic: 'commentAdded', event: comment('c1') }]),
    ).toBe(0);
    expect(db.outgoingWebhookDelivery.createMany).not.toHaveBeenCalled();
  });

  it('looks up webhooks once per workspace and event type', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb();
    const count = await enqueueChanges(db as never, [
      { topic: 'commentAdded', event: comment('c1') },
      { topic: 'commentAdded', event: comment('c2') },
      { topic: 'commentAdded', event: comment('c3', 'ws2') },
      { topic: 'taskDeleted', event: { id: 't1', workspaceId: 'ws1', projectId: null } },
    ]);
    expect(count).toBe(4);
    expect(db.outgoingWebhook.findMany).toHaveBeenCalledTimes(3);
    expect(db.outgoingWebhookDelivery.createMany).toHaveBeenCalledTimes(1);
  });

  it('queues the matching event for each change topic', async () => {
    setWebhookConfig(CONFIG);
    const db = mockDb();
    const completedAt = new Date(5);
    const entity = { id: 'x1', workspaceId: 'ws1', number: 7, completedAt } as never;
    const topics = [
      'taskChanged',
      'taskDeleted',
      'projectChanged',
      'initiativeChanged',
      'decisionChanged',
      'commentAdded',
    ] as const;
    expect(
      await enqueueChanges(
        db as never,
        topics.map((topic) => ({ topic, event: entity })),
      ),
    ).toBe(6);
    const [{ data }] = db.outgoingWebhookDelivery.createMany.mock.calls[0];
    const rows = data as { eventType: string; payload: string }[];
    expect(rows.map((row) => row.eventType)).toEqual([
      'task.changed',
      'task.deleted',
      'project.changed',
      'initiative.changed',
      'decision.changed',
      'comment.added',
    ]);
    expect(JSON.parse(rows[1].payload).data).toEqual({ id: 'x1', workspaceId: 'ws1' });
    expect(JSON.parse(rows[2].payload).data.completedAt).toBe(completedAt.toISOString());
    expect(JSON.parse(rows[4].payload).data).toMatchObject({
      blockedTasks: [{ id: 't1', displayId: 'ORCA-1' }],
      blockedProjects: [{ id: 'p1' }],
    });
  });

  it('queues nothing while webhooks are off', async () => {
    const db = mockDb();
    expect(
      await enqueueChanges(db as never, [{ topic: 'commentAdded', event: comment('c1') }]),
    ).toBe(0);
    expect(db.outgoingWebhook.findMany).not.toHaveBeenCalled();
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
