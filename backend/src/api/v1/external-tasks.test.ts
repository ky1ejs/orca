import { describe, expect, it, vi } from 'vitest';
import { withTransactions } from '../../test-support/transactions.js';
import { handlePurgeExternalTasks } from './external-tasks.js';

vi.mock('./http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./http.js')>()),
  authenticateApiRequest: vi.fn().mockResolvedValue({
    apiKey: { id: 'key1' },
    workspace: { id: 'ws1' },
  }),
}));

const TASK_COUNT = 1201;

/** External tasks t0…t1200; each links to an outside task and t0 is the parent of t1. */
const tasks = Array.from({ length: TASK_COUNT }, (_, i) => ({
  id: `t${i}`,
  displayId: `ORCA-${i}`,
  attachments: [],
  comments: [],
  sourceRelationships: [{ targetTaskId: `outside${i % 3}` }],
  targetRelationships: [],
  parentId: i === 1 ? 't0' : null,
  subTasks: i === 0 ? [{ id: 't1' }] : [],
}));

describe('handlePurgeExternalTasks', () => {
  it('deletes and announces a big purge in chunks, refreshing only tasks outside it', async () => {
    const prisma = withTransactions({
      $executeRaw: vi.fn(),
      deletedExternalUser: { upsert: vi.fn() },
      auditEvent: { deleteMany: vi.fn() },
      task: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce(tasks)
          .mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
            Promise.resolve(where.id.in.map((id) => ({ id, workspaceId: 'ws1' }))),
          ),
        deleteMany: vi.fn(),
      },
    });
    const pubsub = { publish: vi.fn(), subscribe: vi.fn() };
    // The purge logs every deleted display ID.
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const response = await handlePurgeExternalTasks(
      new Request('http://localhost/api/v1/external-tasks', { method: 'DELETE' }),
      new URL('http://localhost/api/v1/external-tasks?externalUserRef=person-1'),
      { prisma, pubsub } as never,
    );

    expect(response.status).toBe(200);
    expect((await response.json()).deletedTaskCount).toBe(TASK_COUNT);
    // One transaction to read the tasks, then one per chunk of 500.
    expect(prisma.$transaction).toHaveBeenCalledTimes(4);
    const chunks = prisma.task.deleteMany.mock.calls.map(
      (call) => (call[0] as { where: { id: { in: string[] } } }).where.id.in.length,
    );
    expect(chunks).toEqual([500, 500, 201]);

    const published = (topic: string) =>
      pubsub.publish.mock.calls
        .filter(([t]) => t === topic)
        .map(([, event]) => (event as { id: string }).id);
    expect(new Set(published('taskDeleted')).size).toBe(TASK_COUNT);
    // Each chunk refreshes the outside tasks it linked to; t1's parent t0 is purged too.
    expect(published('taskChanged').sort()).toEqual(
      Array.from({ length: 3 }, () => ['outside0', 'outside1', 'outside2'])
        .flat()
        .sort(),
    );
  });
});
