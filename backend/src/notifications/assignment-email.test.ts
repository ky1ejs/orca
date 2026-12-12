import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAssignmentEmail,
  queueAssignmentEmail,
  sendDueAssignmentEmails,
} from './assignment-email.js';
import { setMailer, type Mailer } from './mailer.js';

const NOW = new Date('2026-12-12T12:00:00Z');

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 't1',
    displayId: 'PILLAR-2',
    title: 'Decision: pick a token',
    assigneeId: 'u1',
    status: 'TODO',
    archivedAt: null,
    project: { name: 'Loop' },
    workspace: { name: 'pillar', deletedAt: null, memberships: [{ userId: 'u1' }] },
    ...overrides,
  };
}

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'n1',
    userId: 'u1',
    user: { email: 'kyle@example.com', notifyByEmail: true },
    task: makeTask(),
    ...overrides,
  };
}

function createPrisma(rows: ReturnType<typeof makeRow>[], { locked = true } = {}) {
  const queue = {
    groupBy: vi
      .fn()
      .mockResolvedValue([...new Set(rows.map((r) => r.userId))].map((userId) => ({ userId }))),
    findMany: vi.fn().mockResolvedValue(rows),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ locked }]),
    taskAssignmentNotification: queue,
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  return { prisma, queue };
}

function createMailer(fail = false) {
  return {
    send: vi.fn(async () => {
      if (fail) throw new Error('Resend refused the email: 500');
    }),
  } satisfies Mailer;
}

function send(prisma: ReturnType<typeof createPrisma>['prisma'], mailer: Mailer) {
  return sendDueAssignmentEmails(prisma as never, mailer, { now: NOW });
}

describe('queueAssignmentEmail', () => {
  beforeEach(() => setMailer(createMailer()));
  afterEach(() => setMailer(null));

  function queueFor(actor: { userId: string; viaAgent?: boolean }) {
    const prisma = { taskAssignmentNotification: { create: vi.fn().mockResolvedValue({}) } };
    const done = queueAssignmentEmail({ prisma: prisma as never, ...actor }, 't1', 'u1');
    return { create: prisma.taskAssignmentNotification.create, done };
  }

  it('queues a row when someone else assigns the task', async () => {
    const { create, done } = queueFor({ userId: 'u2' });
    await done;
    expect(create).toHaveBeenCalledWith({ data: { userId: 'u1', taskId: 't1' } });
  });

  it('queues a row when an agent signed in as the assignee assigns it', async () => {
    const { create, done } = queueFor({ userId: 'u1', viaAgent: true });
    await done;
    expect(create).toHaveBeenCalled();
  });

  it('skips a person assigning themselves in the app', async () => {
    const { create, done } = queueFor({ userId: 'u1' });
    await done;
    expect(create).not.toHaveBeenCalled();
  });

  it('skips when email is off', async () => {
    setMailer(null);
    const { create, done } = queueFor({ userId: 'u2' });
    await done;
    expect(create).not.toHaveBeenCalled();
  });

  it('never throws when the queue write fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prisma = {
      taskAssignmentNotification: { create: vi.fn().mockRejectedValue(new Error('db down')) },
    };
    await expect(
      queueAssignmentEmail({ prisma: prisma as never, userId: 'u2' }, 't1', 'u1'),
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('buildAssignmentEmail', () => {
  const task = {
    displayId: 'PILLAR-2',
    title: 'Decision: pick a token',
    workspaceName: 'pillar',
    projectName: 'Loop',
  };

  it('names the task in the subject when there is one', () => {
    const email = buildAssignmentEmail([task], 'https://orca.example.com');
    expect(email.subject).toBe('Assigned to you: PILLAR-2 Decision: pick a token');
    expect(email.text).toContain('PILLAR-2  Decision: pick a token');
    expect(email.text).toContain('pillar / Loop');
    expect(email.text).toContain('Open Orca: https://orca.example.com');
    expect(email.text).toContain('under Notifications');
  });

  it('counts the tasks in the subject when there are several', () => {
    const email = buildAssignmentEmail(
      [task, { ...task, displayId: 'PILLAR-3', projectName: null }],
      null,
    );
    expect(email.subject).toBe('2 tasks assigned to you in Orca');
    expect(email.text).toContain('PILLAR-3');
    expect(email.text).not.toContain('Open Orca');
  });

  it('keeps a title with line breaks on one line', () => {
    const email = buildAssignmentEmail([{ ...task, title: 'Line one\r\nBcc: someone' }], null);
    expect(email.subject).toBe('Assigned to you: PILLAR-2 Line one Bcc: someone');
    expect(email.text).not.toContain('\r');
  });

  it('caps a long subject', () => {
    const email = buildAssignmentEmail([{ ...task, title: 'x'.repeat(500) }], null);
    expect(email.subject.length).toBe(150);
  });
});

describe('sendDueAssignmentEmails', () => {
  afterEach(() => vi.restoreAllMocks());

  function expectTaken(queue: ReturnType<typeof createPrisma>['queue'], ids: string[]) {
    expect(queue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ids } },
      data: { processedAt: NOW },
    });
  }

  it("sends one email for all of a user's due rows after taking them", async () => {
    const { prisma, queue } = createPrisma([
      makeRow(),
      makeRow({ id: 'n2', task: makeTask({ id: 't2', displayId: 'PILLAR-3' }) }),
    ]);
    const mailer = createMailer();

    expect(await send(prisma, mailer)).toBe(1);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'kyle@example.com',
        subject: '2 tasks assigned to you in Orca',
      }),
    );
    expectTaken(queue, ['n1', 'n2']);
  });

  it('asks only for users whose oldest row has waited out the batch delay', async () => {
    const { prisma, queue } = createPrisma([]);
    await send(prisma, createMailer());

    expect(queue.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        having: { createdAt: { _min: { lte: new Date(NOW.getTime() - 2 * 60 * 1000) } } },
      }),
    );
    expect(queue.findMany).not.toHaveBeenCalled();
  });

  it('does nothing when another machine holds the lock', async () => {
    const { prisma, queue } = createPrisma([makeRow()], { locked: false });
    expect(await send(prisma, createMailer())).toBe(0);
    expect(queue.groupBy).not.toHaveBeenCalled();
  });

  it.each([
    ['reassigned', makeRow({ task: makeTask({ assigneeId: 'u2' }) })],
    ['done', makeRow({ task: makeTask({ status: 'DONE' }) })],
    ['cancelled', makeRow({ task: makeTask({ status: 'CANCELLED' }) })],
    ['archived', makeRow({ task: makeTask({ archivedAt: NOW }) })],
    [
      'in a deleted workspace',
      makeRow({
        task: makeTask({
          workspace: { name: 'pillar', deletedAt: NOW, memberships: [{ userId: 'u1' }] },
        }),
      }),
    ],
    [
      'in a workspace the user left',
      makeRow({
        task: makeTask({ workspace: { name: 'pillar', deletedAt: null, memberships: [] } }),
      }),
    ],
    [
      'for a user who turned emails off',
      makeRow({ user: { email: 'kyle@example.com', notifyByEmail: false } }),
    ],
  ])('takes a row without an email when the task is %s', async (_name, row) => {
    const { prisma, queue } = createPrisma([row]);
    const mailer = createMailer();

    expect(await send(prisma, mailer)).toBe(0);
    expect(mailer.send).not.toHaveBeenCalled();
    expectTaken(queue, ['n1']);
  });

  it('lists a task once when it has two pending rows', async () => {
    const { prisma } = createPrisma([makeRow(), makeRow({ id: 'n2' })]);
    const mailer = createMailer();

    await send(prisma, mailer);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Assigned to you: PILLAR-2 Decision: pick a token' }),
    );
  });

  it('puts the rows back after a failed send and gives up on rows out of tries', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { prisma, queue } = createPrisma([makeRow()]);

    expect(await send(prisma, createMailer(true))).toBe(0);
    expect(queue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n1'] } },
      data: { processedAt: null, attempts: { increment: 1 } },
    });
    expect(queue.updateMany).toHaveBeenLastCalledWith({
      where: { id: { in: ['n1'] }, attempts: { gte: 5 } },
      data: { processedAt: NOW },
    });
  });
});
