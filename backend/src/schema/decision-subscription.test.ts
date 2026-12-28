import { createPubSub } from 'graphql-yoga';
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
    const pubsub = createPubSub<{ decisionChanged: [ReturnType<typeof DECISION>] }>();
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({ workspace: { deletedAt: null } })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ workspace: { deletedAt: null } });
    const ctx = {
      pubsub,
      prisma: { workspaceMembership: { findUnique } },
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

      // Publish before pulling again. Readiness must follow PubSub registration.
      const first = DECISION('member-workspace', 'd1');
      pubsub.publish('decisionChanged', first);
      await expect(iterator.next()).resolves.toEqual({ value: { decision: first }, done: false });

      pubsub.publish('decisionChanged', DECISION('other-workspace', 'd2'));
      pubsub.publish('decisionChanged', DECISION('member-workspace', 'd3'));
      const marker = DECISION('still-a-member', 'd4');
      pubsub.publish('decisionChanged', marker);
      await expect(iterator.next()).resolves.toEqual({ value: { decision: marker }, done: false });
      expect(findUnique).toHaveBeenCalledTimes(4);
    } finally {
      await iterator.return?.();
    }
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
