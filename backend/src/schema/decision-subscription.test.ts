import { describe, expect, it, vi } from 'vitest';
import { decisionResolvers } from './decision.js';

const DECISION = (workspaceId: string, id: string) => ({
  id,
  workspaceId,
  number: 1,
  status: 'OPEN',
});

describe('myDecisionChanged', () => {
  it('reads only current member workspaces and rechecks access before loading changes', async () => {
    const first = DECISION('member-workspace', 'd1');
    const heads = vi
      .fn()
      .mockResolvedValueOnce([{ workspaceId: 'member-workspace', seq: 1 }])
      .mockResolvedValueOnce([{ workspaceId: 'member-workspace', seq: 2 }])
      .mockResolvedValueOnce([{ workspaceId: 'member-workspace', seq: 3 }])
      .mockResolvedValue([]);
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce([{ decisionId: first.id }])
      .mockResolvedValueOnce([{ decisionId: 'revoked' }]);
    const findMany = vi.fn().mockResolvedValueOnce([first]).mockResolvedValueOnce([]);
    const ctx = {
      prisma: {
        changeFeedHead: { findMany: heads },
        changeEvent: { groupBy },
        decision: { findMany },
      },
      userId: 'viewer',
    };
    const subscription = decisionResolvers.Subscription.myDecisionChanged.subscribe(
      {} as never,
      {} as never,
      ctx as never,
    );
    const iterator = subscription[Symbol.asyncIterator]();
    try {
      await expect(iterator.next()).resolves.toEqual({ value: { decision: null }, done: false });
      await expect(iterator.next()).resolves.toEqual({ value: { decision: first }, done: false });
      // The revoked payload is skipped and the next poll notices membership loss.
      await expect(iterator.next()).resolves.toEqual({ value: { decision: null }, done: false });

      const workspace = { deletedAt: null, memberships: { some: { userId: 'viewer' } } };
      expect(heads).toHaveBeenCalledWith({
        where: { workspace },
        select: { workspaceId: true, seq: true },
      });
      expect(groupBy).toHaveBeenNthCalledWith(1, {
        by: ['decisionId'],
        where: {
          eventType: 'DECISION_CHANGED',
          OR: [{ workspaceId: 'member-workspace', seq: { gt: 1, lte: 2 } }],
        },
      });
      expect(findMany).toHaveBeenLastCalledWith({ where: { id: { in: ['revoked'] }, workspace } });
    } finally {
      await iterator.return?.();
    }
  }, 10000);

  it('keeps the workspace-scoped subscription used by older clients', async () => {
    async function* source() {
      yield DECISION('member-workspace', 'd1');
      yield DECISION('other-workspace', 'd2');
    }
    const ctx = {
      pubsub: { subscribe: vi.fn(() => source()) },
      prisma: {
        workspace: { findUnique: vi.fn().mockResolvedValue({ deletedAt: null }) },
        workspaceMembership: {
          findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER', workspace: { deletedAt: null } }),
        },
      },
      userId: 'viewer',
    };

    const subscription = await decisionResolvers.Subscription.decisionChanged.subscribe(
      {} as never,
      { workspaceId: 'member-workspace' },
      ctx as never,
    );
    const iterator = subscription[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({
      value: DECISION('member-workspace', 'd1'),
      done: false,
    });
    await expect(iterator.next()).resolves.toEqual({ value: undefined, done: true });
  });
});
