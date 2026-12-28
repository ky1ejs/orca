import { describe, expect, it, vi } from 'vitest';
import { withTransactions } from '../test-support/transactions.js';
import { decisionResolvers } from './decision.js';

const workspace = { id: 'ws1', deletedAt: null };
const membership = { role: 'OWNER' };

function listContext() {
  return {
    prisma: {
      workspace: { findUnique: vi.fn().mockResolvedValue(workspace) },
      workspaceMembership: { findUnique: vi.fn().mockResolvedValue(membership) },
      decision: { findMany: vi.fn().mockResolvedValue([]) },
    },
    userId: 'u1',
  };
}

describe('decision kind and title', () => {
  it('rejects overlong titles after checking workspace access', async () => {
    const ctx = {
      prisma: {
        workspace: { findUnique: vi.fn().mockResolvedValue(workspace) },
        workspaceMembership: { findUnique: vi.fn().mockResolvedValue(membership) },
      },
      userId: 'u1',
    };
    await expect(
      decisionResolvers.Mutation.createDecision(
        {} as never,
        {
          input: {
            workspaceId: 'ws1',
            question: 'Proceed?',
            title: 'x'.repeat(81),
            deciderId: 'u1',
          },
        } as never,
        ctx as never,
      ),
    ).rejects.toThrow('The title is longer than 80 characters');
  });

  it('accepts 80 Unicode code points and rejects 81 on create and update', async () => {
    const title = '🚢'.repeat(80);
    const decision = {
      id: 'd1',
      workspaceId: workspace.id,
      deciderId: 'u1',
      status: 'OPEN',
      title: null,
      recommendationReason: null,
    };
    const ctx = listContext();
    const prisma = withTransactions({
      ...ctx.prisma,
      workspace: {
        ...ctx.prisma.workspace,
        update: vi.fn().mockResolvedValue({ decisionCounter: 1 }),
      },
      decision: {
        ...ctx.prisma.decision,
        create: vi.fn().mockResolvedValue({ ...decision, title }),
        findUnique: vi.fn().mockResolvedValue(decision),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ ...decision, title }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      auditEvent: { create: vi.fn() },
    });
    const context = { ...ctx, prisma, pubsub: { publish: vi.fn() } } as never;
    const create = (title: string) =>
      decisionResolvers.Mutation.createDecision(
        {} as never,
        { input: { workspaceId: workspace.id, deciderId: 'u1', question: 'Proceed?', title } },
        context,
      );
    const update = (title: string) =>
      decisionResolvers.Mutation.updateDecision(
        {} as never,
        { id: decision.id, input: { title } },
        context,
      );

    await expect(create(title)).resolves.toMatchObject({ title });
    await expect(update(title)).resolves.toMatchObject({ title });
    expect(prisma.decision.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title }) }),
    );
    expect(prisma.decision.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title }) }),
    );
    await expect(create(title + '🚢')).rejects.toThrow('The title is longer than 80 characters');
    await expect(update(title + '🚢')).rejects.toThrow('The title is longer than 80 characters');
    expect(prisma.decision.create).toHaveBeenCalledTimes(1);
    expect(prisma.decision.updateMany).toHaveBeenCalledTimes(1);
  });

  it('denies a non-member before listing decisions', async () => {
    const ctx = listContext();
    ctx.prisma.workspaceMembership.findUnique.mockResolvedValue(null);
    await expect(
      decisionResolvers.Query.decisions(
        {} as never,
        { workspaceId: 'ws1', filter: { kind: 'DO' } } as never,
        ctx as never,
      ),
    ).rejects.toThrow('Workspace not found');
    expect(ctx.prisma.decision.findMany).not.toHaveBeenCalled();
  });

  it('uses the question when a decision has no title', () => {
    expect(decisionResolvers.Decision.title({ question: 'Can we ship?' } as never)).toBe(
      'Can we ship?',
    );
    expect(
      decisionResolvers.Decision.title({ question: 'Can we ship?', title: 'Release' } as never),
    ).toBe('Release');
  });

  it('filters CHOOSE to explicit and unset kinds, and other kinds exactly', async () => {
    const ctx = listContext();
    await decisionResolvers.Query.decisions(
      {} as never,
      { workspaceId: 'ws1', filter: { kind: 'CHOOSE' } } as never,
      ctx as never,
    );
    expect(ctx.prisma.decision.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ workspaceId: 'ws1' }, { OR: [{ kind: 'CHOOSE' }, { kind: null }] }] },
      }),
    );
    await decisionResolvers.Query.decisions(
      {} as never,
      { workspaceId: 'ws1', filter: { kind: 'APPROVE' } } as never,
      ctx as never,
    );
    expect(ctx.prisma.decision.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { AND: [{ workspaceId: 'ws1' }, { kind: 'APPROVE' }] } }),
    );
  });
});

describe('queue answer actions', () => {
  const answeredAt = new Date('2026-12-28T12:00:00Z');
  const existing = {
    id: 'd1',
    workspaceId: workspace.id,
    deciderId: 'u1',
    createdById: 'u2',
    status: 'ANSWERED',
    chosenOption: 'A',
    options: [{ key: 'A', title: 'Ship' }],
    answeredAt,
    updatedAt: answeredAt,
  };

  function mutationContext(decision: Record<string, unknown>, userId = 'u1') {
    const ctx = listContext();
    const prisma = withTransactions({
      ...ctx.prisma,
      decision: {
        findUnique: vi.fn().mockResolvedValue(decision),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ ...decision, status: 'OPEN' }),
      },
      decisionAnswer: { create: vi.fn() },
      auditEvent: { create: vi.fn() },
    });
    return { prisma, ctx: { ...ctx, prisma, userId, pubsub: { publish: vi.fn() } } as never };
  }

  it.each([
    { user: 'u2', version: answeredAt, acknowledgedAt: null, code: 'FORBIDDEN' },
    { user: 'u1', version: new Date(0), acknowledgedAt: null, code: 'BAD_USER_INPUT' },
    { user: 'u1', version: answeredAt, acknowledgedAt: answeredAt, code: 'ANSWER_ACKNOWLEDGED' },
  ])(
    'rejects Undo with $code without modifying the answer',
    async ({ user, version, acknowledgedAt, code }) => {
      const { prisma, ctx } = mutationContext({ ...existing, acknowledgedAt }, user);
      await expect(
        decisionResolvers.Mutation.reopenDecision(
          {} as never,
          { id: existing.id, undo: { answeredAt: version } },
          ctx,
        ),
      ).rejects.toMatchObject({ extensions: { code } });
      expect(prisma.decision.updateMany).not.toHaveBeenCalled();
      expect(prisma.decisionAnswer.create).not.toHaveBeenCalled();
    },
  );

  it('guards against a concurrent acknowledgement and leaves the history untouched', async () => {
    const { prisma, ctx } = mutationContext({ ...existing, acknowledgedAt: null });
    prisma.decision.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      decisionResolvers.Mutation.reopenDecision(
        {} as never,
        { id: existing.id, undo: { answeredAt } },
        ctx,
      ),
    ).rejects.toThrow('The decision changed while you were acting on it');
    expect(prisma.decision.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: existing.id,
          status: 'ANSWERED',
          deciderId: 'u1',
          answeredAt,
          acknowledgedAt: null,
        },
      }),
    );
    expect(prisma.decisionAnswer.create).not.toHaveBeenCalled();
  });

  it('refuses an answer to the old option order before saving it', async () => {
    const updatedAt = new Date(answeredAt.getTime() + 1000);
    const { prisma, ctx } = mutationContext({
      ...existing,
      status: 'OPEN',
      updatedAt,
      options: [
        { key: 'A', title: 'Wait' },
        { key: 'B', title: 'Ship' },
      ],
    });
    await expect(
      decisionResolvers.Mutation.answerDecision(
        {} as never,
        { id: existing.id, input: { chosenOption: 'A', ifUpdatedAt: answeredAt } },
        ctx,
      ),
    ).rejects.toThrow('The decision changed while you were acting on it');
    expect(prisma.decision.updateMany).not.toHaveBeenCalled();
  });

  it.each(['DO', 'CHECK'])('records completion words for %s even with options', async (kind) => {
    const decision = { ...existing, kind, status: 'OPEN', answeredAt: null };
    const { prisma, ctx } = mutationContext(decision);
    prisma.decision.findUniqueOrThrow.mockResolvedValue({ ...decision, status: 'ANSWERED' });
    await expect(
      decisionResolvers.Mutation.answerDecision(
        {} as never,
        { id: decision.id, input: { answer: 'Done' } },
        ctx,
      ),
    ).resolves.toMatchObject({ status: 'ANSWERED' });
    expect(prisma.decision.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ answer: 'Done', chosenOption: null, status: 'ANSWERED' }),
      }),
    );
  });
});
