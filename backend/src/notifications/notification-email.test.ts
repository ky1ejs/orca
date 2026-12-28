import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildNotificationEmail,
  pruneNotificationEmails,
  queueAssignmentEmail,
  queueDecisionEmail,
  sendDueNotificationEmails,
} from './notification-email.js';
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
    workspace: { name: 'pillar', slug: 'pillar', deletedAt: null, memberships: [{ userId: 'u1' }] },
    ...overrides,
  };
}

function makeDecision(overrides: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    number: 3,
    question: 'Which token store?',
    blockedTasks: [{ displayId: 'PILLAR-8', title: 'Add secure storage' }],
    blockedProjects: [{ name: 'Credential migration' }],
    deciderId: 'u1',
    status: 'OPEN',
    askerName: 'Loop agent' as string | null,
    createdBy: { name: 'Kyle' },
    workspace: { name: 'pillar', slug: 'pillar', deletedAt: null, memberships: [{ userId: 'u1' }] },
    ...overrides,
  };
}

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'n1',
    userId: 'u1',
    attempts: 0,
    user: { email: 'kyle@example.com', notifyByEmail: true },
    task: makeTask() as ReturnType<typeof makeTask> | null,
    decision: null as ReturnType<typeof makeDecision> | null,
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
    notificationEmail: queue,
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
  return sendDueNotificationEmails(prisma as never, mailer, { now: NOW });
}

describe('queueAssignmentEmail', () => {
  beforeEach(() => setMailer(createMailer()));
  afterEach(() => setMailer(null));

  function queueFor(actor: { userId: string; viaAgent?: boolean }) {
    const prisma = { notificationEmail: { create: vi.fn().mockResolvedValue({}) } };
    const done = queueAssignmentEmail({ prisma: prisma as never, ...actor }, 't1', 'u1');
    return { create: prisma.notificationEmail.create, done };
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
      notificationEmail: { create: vi.fn().mockRejectedValue(new Error('db down')) },
    };
    await expect(
      queueAssignmentEmail({ prisma: prisma as never, userId: 'u2' }, 't1', 'u1'),
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('queueDecisionEmail', () => {
  beforeEach(() => setMailer(createMailer()));
  afterEach(() => setMailer(null));

  it('queues a row for the decider', async () => {
    const create = vi.fn().mockResolvedValue({});
    await queueDecisionEmail(
      { prisma: { notificationEmail: { create } } as never, userId: 'u2' },
      'd1',
      'u1',
    );
    expect(create).toHaveBeenCalledWith({ data: { userId: 'u1', decisionId: 'd1' } });
  });

  it('skips a person putting a decision to themselves in the app', async () => {
    const create = vi.fn().mockResolvedValue({});
    await queueDecisionEmail(
      { prisma: { notificationEmail: { create } } as never, userId: 'u1' },
      'd1',
      'u1',
    );
    expect(create).not.toHaveBeenCalled();
  });
});

describe('buildNotificationEmail', () => {
  const task: {
    displayId: string;
    title: string;
    workspaceName: string;
    workspaceSlug: string;
    projectName: string | null;
  } = {
    displayId: 'PILLAR-2',
    title: 'Decision: pick a token',
    workspaceName: 'Pillar',
    workspaceSlug: 'pillar',
    projectName: 'Loop',
  };
  const decision = {
    displayId: 'PILLAR-D3',
    question: 'Which token store?',
    workspaceName: 'Pillar',
    workspaceSlug: 'pillar',
    askedBy: 'Loop agent',
    blockedTasks: [],
    blockedProjects: [],
  };
  const build = (
    tasks: (typeof task)[],
    appUrl: string | null,
    decisions: (typeof decision)[] = [],
  ) => buildNotificationEmail({ tasks, decisions }, appUrl);

  it('names the task in the subject when there is one', () => {
    const email = build([task], 'https://orca.example.com');
    expect(email.subject).toBe('Assigned to you: PILLAR-2 Decision: pick a token');
    expect(email.text).toContain('PILLAR-2  Decision: pick a token');
    expect(email.text).toContain('Pillar / Loop');
    expect(email.text).toContain('https://orca.example.com/pillar/tasks/PILLAR-2');
    expect(email.text).toContain('under Notifications');
  });

  it('counts the tasks in the subject when there are several', () => {
    const email = build([task, { ...task, displayId: 'PILLAR-3', projectName: null }], null);
    expect(email.subject).toBe('2 tasks waiting on you in Orca');
    expect(email.text).toContain('PILLAR-3');
    expect(email.text).not.toContain('http');
  });

  it('keeps a title with line breaks on one line', () => {
    const email = build([{ ...task, title: 'Line one\r\nBcc: someone' }], null);
    expect(email.subject).toBe('Assigned to you: PILLAR-2 Line one Bcc: someone');
    expect(email.text).not.toContain('\r');
  });

  it('strips control characters from a title', () => {
    const email = build([{ ...task, title: 'Ring\u0007 the\u0000bell\u007f\u0085now' }], null);
    expect(email.subject).toBe('Assigned to you: PILLAR-2 Ring the bell now');
  });

  it('names the decision in the subject when there is one', () => {
    const email = build([], null, [decision]);
    expect(email.subject).toBe('Decision for you: PILLAR-D3 Which token store?');
    expect(email.text).toContain('PILLAR-D3  Which token store?');
    expect(email.text).toContain('Pillar, asked by Loop agent');
  });

  it('links each decision and task to its page in the web app', () => {
    const email = build([task], 'https://orca.example.com/', [decision]);
    const lines = email.text.split('\n');
    const after = (text: string) => lines[lines.findIndex((l) => l.startsWith(text)) + 2];
    expect(after('PILLAR-D3')).toBe('https://orca.example.com/pillar/decisions/PILLAR-D3');
    expect(after('PILLAR-2')).toBe('https://orca.example.com/pillar/tasks/PILLAR-2');
  });

  it('leaves the links out when the app URL is not http(s)', () => {
    for (const appUrl of ['javascript:alert(1)', 'not a url']) {
      expect(build([task], appUrl, [decision]).text).not.toMatch(/pillar\/(tasks|decisions)/);
    }
  });

  it('lists decisions before tasks when both are waiting', () => {
    const email = build([task], null, [decision]);
    expect(email.subject).toBe('1 decision and 1 task waiting on you in Orca');
    expect(email.text.indexOf('PILLAR-D3')).toBeLessThan(email.text.indexOf('PILLAR-2'));
  });

  it('caps a long subject', () => {
    const email = build([{ ...task, title: 'x'.repeat(500) }], null);
    expect(email.subject.length).toBe(150);
  });
});

describe('sendDueNotificationEmails', () => {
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
        subject: '2 tasks waiting on you in Orca',
      }),
    );
    expectTaken(queue, ['n1', 'n2']);
  });

  it("waits until a user's notifications stop coming, or the oldest has waited ten minutes", async () => {
    const { prisma, queue } = createPrisma([]);
    await send(prisma, createMailer());

    const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60 * 1000);
    expect(queue.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        having: {
          OR: [
            { createdAt: { _max: { lte: minutesAgo(2) } } },
            { createdAt: { _min: { lte: minutesAgo(10) } } },
          ],
        },
      }),
    );
    expect(queue.findMany).not.toHaveBeenCalled();
  });

  it('leaves rows that are waiting out a retry delay', async () => {
    const { prisma, queue } = createPrisma([]);
    await send(prisma, createMailer());

    expect(queue.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { processedAt: null, OR: [{ retryAfter: null }, { retryAfter: { lte: NOW } }] },
      }),
    );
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
          workspace: {
            name: 'pillar',
            slug: 'pillar',
            deletedAt: NOW,
            memberships: [{ userId: 'u1' }],
          },
        }),
      }),
    ],
    [
      'in a workspace the user left',
      makeRow({
        task: makeTask({
          workspace: { name: 'pillar', slug: 'pillar', deletedAt: null, memberships: [] },
        }),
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

  it('emails the decider about an open decision', async () => {
    const { prisma, queue } = createPrisma([makeRow({ task: null, decision: makeDecision() })]);
    const mailer = createMailer();

    expect(await send(prisma, mailer)).toBe(1);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Decision for you: PILLAR-D3 Which token store?',
        text: expect.stringContaining('Waiting task: PILLAR-8 Add secure storage'),
      }),
    );
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('Waiting project: Credential migration'),
      }),
    );
    expectTaken(queue, ['n1']);
  });

  it("links the decision to its workspace's page in the web app", async () => {
    const { prisma } = createPrisma([
      makeRow({
        task: null,
        decision: makeDecision({
          workspace: {
            name: 'Pillar',
            slug: 'pillar',
            deletedAt: null,
            memberships: [{ userId: 'u1' }],
          },
        }),
      }),
    ]);
    const mailer = createMailer();

    await sendDueNotificationEmails(prisma as never, mailer, {
      now: NOW,
      appUrl: 'https://orca.example.com',
    });
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('https://orca.example.com/pillar/decisions/PILLAR-D3'),
      }),
    );
  });

  it('names the person who filed a decision when they asked it themselves', async () => {
    const { prisma } = createPrisma([
      makeRow({ task: null, decision: makeDecision({ askerName: null }) }),
    ]);
    const mailer = createMailer();

    await send(prisma, mailer);
    expect(mailer.send).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('asked by Kyle') }),
    );
  });

  it.each([
    ['answered', makeDecision({ status: 'ANSWERED' })],
    ['cancelled', makeDecision({ status: 'CANCELLED' })],
    ['handed to someone else', makeDecision({ deciderId: 'u2' })],
    [
      'in a workspace the user left',
      makeDecision({
        workspace: { name: 'pillar', slug: 'pillar', deletedAt: null, memberships: [] },
      }),
    ],
  ])('takes a row without an email when the decision is %s', async (_name, decision) => {
    const { prisma, queue } = createPrisma([makeRow({ task: null, decision })]);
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

  it('sends a retry with the same idempotency key as the first try', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keys: Array<string | undefined> = [];
    const mailer = {
      send: vi.fn(async (email: { idempotencyKey?: string }) => {
        keys.push(email.idempotencyKey);
        if (keys.length === 1) throw new Error('timed out');
      }),
    } satisfies Mailer;

    await send(createPrisma([makeRow(), makeRow({ id: 'n2' })]).prisma, mailer);
    await send(createPrisma([makeRow({ id: 'n2' }), makeRow()]).prisma, mailer);
    await send(createPrisma([makeRow({ id: 'n3' })]).prisma, mailer);
    expect(keys[0]).toMatch(/^orca-notification-[0-9a-f]{64}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('puts the rows back after a failed send, waiting longer after each failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { prisma, queue } = createPrisma([makeRow({ attempts: 2 })]);

    expect(await send(prisma, createMailer(true))).toBe(0);
    expect(queue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n1'] } },
      data: {
        processedAt: null,
        retryAfter: new Date(NOW.getTime() + 4 * 60 * 1000),
        attempts: { increment: 1 },
      },
    });
    expect(queue.updateMany).toHaveBeenLastCalledWith({
      where: { id: { in: ['n1'] }, attempts: { gte: 5 } },
      data: { processedAt: NOW },
    });
  });

  it("keeps sending to other users when one user's rows can't be put back", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { prisma, queue } = createPrisma([
      makeRow(),
      makeRow({
        id: 'n2',
        userId: 'u2',
        user: { email: 'sam@example.com', notifyByEmail: true },
        task: makeTask({
          id: 't2',
          assigneeId: 'u2',
          workspace: {
            name: 'pillar',
            slug: 'pillar',
            deletedAt: null,
            memberships: [{ userId: 'u2' }],
          },
        }),
      }),
    ]);
    const mailer = createMailer();
    mailer.send.mockRejectedValueOnce(new Error('Resend refused the email: 500'));
    queue.updateMany
      .mockResolvedValueOnce({ count: 2 })
      .mockRejectedValueOnce(new Error('db down'));

    expect(await send(prisma, mailer)).toBe(1);
    expect(mailer.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: 'sam@example.com' }),
    );
  });
});

describe('pruneNotificationEmails', () => {
  it('deletes rows processed more than a week ago', async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 3 });
    const prisma = { notificationEmail: { deleteMany } };

    expect(await pruneNotificationEmails(prisma as never, NOW)).toBe(3);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { processedAt: { lt: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000) } },
    });
  });
});
