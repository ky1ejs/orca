import { describe, expect, it, vi } from 'vitest';
import { commentResolvers } from './comment.js';
import { withTransactions } from '../test-support/transactions.js';

const WORKSPACE = { id: 'ws1', slug: 'orca', deletedAt: null };
const TASK = { id: 't1', workspaceId: 'ws1' };
const PROJECT = { id: 'p1', workspaceId: 'ws1', workspace: WORKSPACE };
const DECISION = { id: 'd1', workspaceId: 'ws1', number: 3 };

function createMockContext() {
  return {
    prisma: withTransactions({
      $queryRaw: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
      task: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(TASK),
        findUnique: vi.fn().mockResolvedValue(TASK),
      },
      project: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(PROJECT),
        findUnique: vi.fn().mockResolvedValue(PROJECT),
      },
      decision: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(DECISION),
        findUnique: vi.fn().mockResolvedValue(DECISION),
      },
      workspace: { findUnique: vi.fn().mockResolvedValue(WORKSPACE) },
      workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) },
      comment: {
        create: vi.fn(({ data }) => Promise.resolve({ id: 'c1', createdAt: new Date(), ...data })),
        findMany: vi.fn().mockResolvedValue([]),
      },
    }),
    pubsub: { publish: vi.fn() },
    loaders: { userById: { load: vi.fn().mockResolvedValue({ id: 'user1', name: 'Kyle' }) } },
    userId: 'user1',
  };
}

const addComment = (ctx: ReturnType<typeof createMockContext>, input: object) =>
  commentResolvers.Mutation.addComment({} as never, { input } as never, ctx as never);

describe('addComment', () => {
  it('adds a trimmed comment to a task as the caller, with its label, and publishes the task and the comment', async () => {
    const ctx = createMockContext();
    const comment = await addComment(ctx, {
      taskId: 't1',
      body: '  step 2 done \n',
      headline: '  Step 2 done  ',
      authorLabel: ' [loop] ',
    });
    expect(ctx.prisma.comment.create).toHaveBeenCalledWith({
      data: {
        body: 'step 2 done',
        headline: 'Step 2 done',
        authorLabel: '[loop]',
        authorId: 'user1',
        workspaceId: 'ws1',
        taskId: 't1',
      },
    });
    expect(comment).toMatchObject({ body: 'step 2 done', headline: 'Step 2 done' });
    expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', TASK);
    expect(ctx.pubsub.publish).toHaveBeenCalledWith('commentAdded', comment);
  });

  it('adds a comment to a project', async () => {
    const ctx = createMockContext();
    await addComment(ctx, { projectId: 'p1', body: 'note', authorLabel: '' });
    expect(ctx.prisma.comment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ projectId: 'p1', authorLabel: null }),
    });
    expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', PROJECT);
  });

  it('adds a comment to a decision named by its display ID', async () => {
    const ctx = createMockContext();
    await addComment(ctx, { decisionId: 'ORCA-D3', body: 'note' });
    expect(ctx.prisma.decision.findUnique).toHaveBeenCalledWith({
      where: { workspaceId_number: { workspaceId: 'ws1', number: 3 } },
    });
    expect(ctx.prisma.comment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ decisionId: 'd1', workspaceId: 'ws1' }),
    });
    expect(ctx.pubsub.publish).toHaveBeenCalledWith('decisionChanged', DECISION);
  });

  it.each([
    [{ body: 'x' }],
    [{ taskId: 't1', projectId: 'p1', body: 'x' }],
    [{ taskId: 't1', decisionId: 'd1', body: 'x' }],
  ])('refuses anything but exactly one subject: %j', async (input) => {
    await expect(addComment(createMockContext(), input)).rejects.toThrow(/exactly one/);
  });

  it('refuses an empty or over-long body and an over-long label', async () => {
    const ctx = createMockContext();
    await expect(addComment(ctx, { taskId: 't1', body: ' \n ' })).rejects.toThrow(/empty/);
    await expect(addComment(ctx, { taskId: 't1', body: 'x'.repeat(20_001) })).rejects.toThrow(
      /longer than 20000/,
    );
    await expect(
      addComment(ctx, { taskId: 't1', body: 'x', authorLabel: 'l'.repeat(101) }),
    ).rejects.toThrow(/authorLabel is longer than 100/);
    expect(ctx.prisma.comment.create).not.toHaveBeenCalled();
  });

  it('accepts omitted headlines and validates supplied headlines as one-line safe text', async () => {
    const ctx = createMockContext();
    await addComment(ctx, { taskId: 't1', body: 'ordinary comment' });
    expect(ctx.prisma.comment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ headline: null }),
    });

    await addComment(ctx, { taskId: 't1', body: 'unicode', headline: '🙂'.repeat(120) });
    await expect(
      addComment(ctx, { taskId: 't1', body: 'too long', headline: '🙂'.repeat(121) }),
    ).rejects.toThrow(/headline is longer than 120/);
    for (const separator of ['\n', '\r', '\u2028', '\u2029']) {
      await expect(
        addComment(ctx, { taskId: 't1', body: 'line break', headline: `first${separator}second` }),
      ).rejects.toThrow(/headline must be one line/);
    }
    await expect(
      addComment(ctx, { taskId: 't1', body: 'control', headline: `hidden\u009b` }),
    ).rejects.toThrow(/unsafe character U\+009B/);
    await expect(
      addComment(ctx, { taskId: 't1', body: 'bidi', headline: `hidden\u202e` }),
    ).rejects.toThrow(/unsafe character U\+202E/);
    expect(ctx.prisma.comment.create).toHaveBeenCalledTimes(2);
  });

  it("refuses a subject in a workspace the caller doesn't belong to", async () => {
    const ctx = createMockContext();
    ctx.prisma.workspaceMembership.findUnique.mockResolvedValue(null);
    await expect(addComment(ctx, { taskId: 't1', body: 'x' })).rejects.toThrow(/not found/);
    await expect(addComment(ctx, { decisionId: 'd1', body: 'x' })).rejects.toThrow(/not found/);
    expect(ctx.prisma.comment.create).not.toHaveBeenCalled();
  });
});

describe('comments fields', () => {
  it('lists newest first, after since, within 1 to 200', async () => {
    const ctx = createMockContext();
    const since = new Date('2026-12-14T00:00:00Z');
    await commentResolvers.Task.comments(
      { id: 't1' } as never,
      { first: 500, since },
      ctx as never,
    );
    expect(ctx.prisma.comment.findMany).toHaveBeenCalledWith({
      where: { taskId: 't1', createdAt: { gt: since } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    await commentResolvers.Decision.comments({ id: 'd1' } as never, { first: 0 }, ctx as never);
    expect(ctx.prisma.comment.findMany).toHaveBeenLastCalledWith({
      where: { decisionId: 'd1' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1,
    });
  });

  it('resolves the author, or null once the account is gone', async () => {
    const ctx = createMockContext();
    const author = commentResolvers.Comment.author as (
      ...args: unknown[]
    ) => Promise<unknown> | null;
    await expect(author({ authorId: 'user1' }, {}, ctx, {})).resolves.toMatchObject({
      name: 'Kyle',
    });
    expect(author({ authorId: null }, {}, ctx, {})).toBeNull();
  });
});
