import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../__generated__/prisma/client.js';
import { writeChanges } from '../changes.js';
import { createPrismaClient } from '../db/create-prisma-client.js';
import { changeFeedResolvers } from '../schema/change-feed.js';
import { workspaceResolvers } from '../schema/workspace.js';
import { pruneChangeEvents, readChanges } from './read.js';
import { recordChanges } from './record.js';

// Against Postgres: the feed's order and gap rules depend on its locks.
describe('change feed', () => {
  const prisma = createPrismaClient();
  const pubsub = { publish: vi.fn(), subscribe: vi.fn() };
  const suffix = randomBytes(6).toString('hex');
  const slug = `feed-${suffix}`;
  let workspaceId = '';
  let userId = '';
  let projectId = '';
  let taskNumber = 0;

  const changes = (
    work: (
      tx: Prisma.TransactionClient,
      emit: Parameters<Parameters<typeof writeChanges>[1]>[1],
    ) => Promise<unknown>,
  ) => writeChanges({ prisma, pubsub }, work);

  const createTask = (title: string, inProject = true) =>
    changes(async (tx, emit) => {
      taskNumber += 1;
      const task = await tx.task.create({
        data: {
          title,
          workspaceId,
          sequenceNumber: taskNumber,
          displayId: `${slug.toUpperCase()}-${taskNumber}`,
          ...(inProject && { projectId }),
        },
      });
      emit('taskChanged', task);
      return task;
    }) as Promise<{ id: string; displayId: string }>;

  const read = (args: Parameters<typeof readChanges>[2]) => readChanges(prisma, workspaceId, args);

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `feed-${suffix}@orca.local`, passwordHash: 'x', name: 'Feed' },
    });
    userId = user.id;
    workspaceId = (
      await prisma.workspace.create({
        data: {
          name: 'Feed',
          slug,
          createdById: user.id,
          memberships: { create: { userId: user.id, role: 'OWNER' } },
        },
      })
    ).id;
    projectId = (await prisma.project.create({ data: { name: 'P', workspaceId } })).id;
  });

  beforeEach(async () => {
    await prisma.changeFeedHead.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    await prisma.decision.deleteMany({ where: { workspaceId } });
    await prisma.comment.deleteMany({ where: { workspaceId } });
    await prisma.task.deleteMany({ where: { workspaceId } });
    await prisma.initiative.deleteMany({ where: { workspaceId } });
    await prisma.project.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('starts at the current cursor and returns what happens after it, in order', async () => {
    await createTask('Before');
    const start = await read({});
    expect(start).toEqual({ events: [], cursor: '1', hasMore: false, missedEvents: false });

    const a = await createTask('A');
    const b = await createTask('B');
    const page = await read({ after: start.cursor });
    expect(page.events.map((e) => [e.seq, e.eventType, e.taskId])).toEqual([
      [2, 'TASK_CHANGED', a.id],
      [3, 'TASK_CHANGED', b.id],
    ]);
    expect(JSON.parse(page.events[0].data)).toMatchObject({ id: a.id, displayId: a.displayId });
    expect(page).toMatchObject({ cursor: '3', hasMore: false, missedEvents: false });

    expect(await read({ after: page.cursor })).toEqual({
      events: [],
      cursor: '3',
      hasMore: false,
      missedEvents: false,
    });
  });

  it('numbers several changes in one transaction together', async () => {
    const start = await read({});
    await changes(async (tx, emit) => {
      for (const name of ['One', 'Two', 'Three']) {
        emit('initiativeChanged', await tx.initiative.create({ data: { name, workspaceId } }));
      }
    });
    const page = await read({ after: start.cursor });
    expect(page.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(page.events.every((e) => e.eventType === 'INITIATIVE_CHANGED')).toBe(true);
  });

  it('records nothing for a transaction that rolls back, and leaves no gap', async () => {
    await expect(
      changes(async (tx, emit) => {
        emit('initiativeChanged', await tx.initiative.create({ data: { name: 'X', workspaceId } }));
        throw new Error('later write failed');
      }),
    ).rejects.toThrow('later write failed');
    await createTask('After');
    const page = await read({ after: '0' });
    expect(page.events.map((e) => e.seq)).toEqual([1]);
  });

  it('pages with hasMore and moves the cursor past events its filters skip', async () => {
    const watched = await createTask('Watched');
    for (let i = 0; i < 3; i++) await createTask(`Other ${i}`, false);
    await changes(async (tx, emit) =>
      emit(
        'commentAdded',
        await tx.comment.create({ data: { workspaceId, body: 'hi', taskId: watched.id } }),
      ),
    );

    const first = await read({ after: '0', first: 2 });
    expect(first.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(first).toMatchObject({ cursor: '2', hasMore: true });
    const rest = await read({ after: first.cursor, first: 2 });
    expect(rest.events.map((e) => e.seq)).toEqual([3, 4]);

    const onlyWatched = await read({ after: '0', taskIds: [watched.id] });
    expect(onlyWatched.events.map((e) => e.eventType)).toEqual(['TASK_CHANGED', 'COMMENT_ADDED']);
    expect(onlyWatched.cursor).toBe('5');

    const comments = await read({ after: '0', events: ['COMMENT_ADDED'] });
    expect(comments.events.map((e) => e.seq)).toEqual([5]);

    // Task 2's project, or the watched task: either matches.
    const either = await read({ after: '0', projectIds: [projectId], taskIds: [watched.id] });
    expect(either.events.map((e) => e.seq)).toEqual([1, 5]);
  });

  it('refuses a cursor past the head or that is no cursor', async () => {
    await createTask('One');
    await expect(read({ after: '2' })).rejects.toThrow("isn't a cursor");
    await expect(read({ after: 'abc' })).rejects.toThrow("isn't a cursor");
    await expect(read({ after: '-1' })).rejects.toThrow("isn't a cursor");
    await expect(read({ after: '0', first: 201 })).rejects.toThrow('first must be');
  });

  it('prunes the oldest events and says when a cursor fell behind them', async () => {
    for (let i = 0; i < 3; i++) await createTask(`T${i}`);
    // Age the first two; the third stays.
    await prisma.changeEvent.updateMany({
      where: { workspaceId, seq: { lte: 2 } },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
    });
    expect(await pruneChangeEvents(prisma)).toBeGreaterThanOrEqual(2);

    expect(await read({ after: '0' })).toMatchObject({ missedEvents: true, cursor: '3' });
    expect(await read({ after: '1' })).toMatchObject({ missedEvents: true });
    const caughtUp = await read({ after: '2' });
    expect(caughtUp).toMatchObject({ missedEvents: false, cursor: '3' });
    expect(caughtUp.events.map((e) => e.seq)).toEqual([3]);
    // Every event gone: a cursor behind the head missed them.
    await prisma.changeEvent.deleteMany({ where: { workspaceId } });
    expect(await read({ after: '2' })).toMatchObject({ events: [], missedEvents: true });
    expect(await read({ after: '3' })).toMatchObject({ events: [], missedEvents: false });
  });

  it("numbers a second writer's events after the first commits, so none is skipped", async () => {
    await createTask('Seed');
    const start = await read({});
    const initiative = (name: string) => ({
      topic: 'initiativeChanged' as const,
      event: {
        id: name,
        name,
        description: null,
        workspaceId,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let firstRecorded = () => {};
    const recorded = new Promise<void>((resolve) => (firstRecorded = resolve));
    const first = prisma.$transaction(async (tx) => {
      await recordChanges(tx, [initiative('first')]);
      firstRecorded();
      await held;
    });
    await recorded;
    let secondDone = false;
    const second = prisma
      .$transaction((tx) => recordChanges(tx, [initiative('second')]))
      .then(() => (secondDone = true));

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondDone).toBe(false);
    // Neither has committed, so a reader sees no new event and its cursor stays.
    expect(await read({ after: start.cursor })).toMatchObject({ events: [], cursor: start.cursor });

    release();
    await Promise.all([first, second]);
    const page = await read({ after: start.cursor });
    expect(page.events.map((e) => [e.seq, JSON.parse(e.data).id])).toEqual([
      [2, 'first'],
      [3, 'second'],
    ]);
  });

  it('lets two writers create the head at once', async () => {
    const task = (id: string) => ({
      topic: 'taskDeleted' as const,
      event: { id, workspaceId, projectId: null },
    });
    await Promise.all(
      ['a', 'b', 'c'].map((id) => prisma.$transaction((tx) => recordChanges(tx, [task(id)]))),
    );
    const page = await read({ after: '0' });
    expect(page.events.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("doesn't deadlock with a write that locks the workspace before the head exists", async () => {
    const deleted = (id: string) => ({
      topic: 'taskDeleted' as const,
      event: { id, workspaceId, projectId },
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const workspaceLocked = new Promise<void>((resolve) => (locked = resolve));
    // As lockWorkspaceForParentChange does, then a change of its own.
    const locker = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
      locked();
      await held;
      await recordChanges(tx, [deleted('locker')]);
    });
    await workspaceLocked;
    const other = prisma.$transaction((tx) => recordChanges(tx, [deleted('other')]));
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await Promise.all([locker, other]);

    const page = await read({ after: '0', projectIds: [projectId] });
    expect(page.events.map((e) => [e.seq, JSON.parse(e.data).id])).toEqual([
      [1, 'locker'],
      [2, 'other'],
    ]);
  });

  it('gives a new workspace its head, so its first change only bumps it', async () => {
    const created = await workspaceResolvers.Mutation.createWorkspace(
      {} as never,
      { input: { name: 'Fresh', slug: `fresh-${suffix}` } },
      { prisma, userId } as never,
    );
    try {
      expect(
        await prisma.changeFeedHead.findUnique({ where: { workspaceId: created.id } }),
      ).toMatchObject({ seq: 0 });
    } finally {
      await prisma.workspace.delete({ where: { id: created.id } });
    }
  });

  describe('Query.changes', () => {
    const query = (args: Record<string, unknown>, asUser = userId) =>
      changeFeedResolvers.Query.changes(
        {} as never,
        { workspaceId, ...args } as never,
        {
          prisma,
          userId: asUser,
        } as never,
      );

    it('takes task and decision display IDs', async () => {
      const task = await createTask('Shown');
      const decision = await changes(async (tx, emit) => {
        const row = await tx.decision.create({
          data: {
            workspaceId,
            number: 1,
            question: 'Which?',
            askerType: 'PERSON',
            createdById: userId,
            deciderId: userId,
          },
        });
        emit('decisionChanged', row);
        return row;
      });

      const byTask = await query({ after: '0', taskIds: [task.displayId.toLowerCase()] });
      expect(byTask.events.map((e) => e.taskId)).toEqual([task.id]);
      const byDecision = await query({ after: '0', decisionIds: [`${slug}-D1`] });
      expect(byDecision.events.map((e) => e.decisionId)).toEqual([(decision as { id: string }).id]);
      expect(JSON.parse(byDecision.events[0].data).displayId).toBe(`${slug.toUpperCase()}-D1`);

      await expect(query({ after: '0', taskIds: [`${slug}-999`] })).rejects.toThrow('No task');
      await expect(query({ after: '0', decisionIds: ['OTHER-D1'] })).rejects.toThrow('No decision');
      await prisma.decision.deleteMany({ where: { workspaceId } });
    });

    it("still shows a purged task's deletion to a poll that watches it by ID", async () => {
      const task = await createTask('Purged');
      await changes(async (tx, emit) => {
        await tx.task.delete({ where: { id: task.id } });
        emit('taskDeleted', { id: task.id, workspaceId, projectId });
      });

      const byId = await query({ after: '0', taskIds: [task.id] });
      expect(byId.events.map((e) => e.eventType)).toEqual(['TASK_CHANGED', 'TASK_DELETED']);
      await expect(query({ after: '0', taskIds: [task.displayId] })).rejects.toThrow(
        'watch tasks by ID',
      );
    });

    it("refuses someone who isn't a member", async () => {
      await expect(query({}, 'not-a-member')).rejects.toThrow('Workspace not found');
    });
  });
});
