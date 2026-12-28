import { describe, expect, it, vi } from 'vitest';
import { decisionResolvers } from './decision.js';

const DECISION = (workspaceId: string, id: string) => ({
  id,
  workspaceId,
  number: 1,
  status: 'OPEN',
});

describe('myDecisionChanged', () => {
  it('streams changes across member workspaces and drops other and revoked workspaces', async () => {
    const events = [
      DECISION('member-workspace', 'd1'),
      DECISION('other-workspace', 'd2'),
      DECISION('member-workspace', 'd3'),
    ];
    async function* source() {
      yield* events;
    }
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({ workspace: { deletedAt: null } })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    const ctx = {
      pubsub: { subscribe: vi.fn(() => source()) },
      prisma: { workspaceMembership: { findUnique } },
      userId: 'viewer',
    };

    const subscription = await decisionResolvers.Subscription.myDecisionChanged.subscribe(
      {} as never,
      {} as never,
      ctx as never,
    );
    const iterator = subscription[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: events[0], done: false });
    await expect(iterator.next()).resolves.toEqual({ value: undefined, done: true });
    expect(findUnique).toHaveBeenCalledTimes(3);
    expect(ctx.pubsub.subscribe).toHaveBeenCalledWith('decisionChanged');
  });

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
