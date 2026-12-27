import { describe, expect, it, vi } from 'vitest';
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
