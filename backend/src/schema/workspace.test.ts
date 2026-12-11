import { describe, expect, it, vi } from 'vitest';
import { workspaceResolvers } from './workspace.js';

const WORKSPACE = {
  id: 'ws1',
  name: 'Mail',
  slug: 'mail',
  taskCounter: 0,
  createdById: 'user1',
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function createMockContext() {
  const prisma = {
    workspace: {
      findUnique: vi.fn().mockResolvedValue(WORKSPACE),
      update: vi.fn().mockResolvedValue(WORKSPACE),
    },
    workspaceMembership: {
      findUnique: vi.fn().mockResolvedValue({ role: 'OWNER' }),
      findMany: vi.fn(),
      count: vi.fn().mockResolvedValue(2),
    },
  };
  return { prisma, pubsub: { publish: vi.fn(), subscribe: vi.fn() }, userId: 'user1' };
}

function deleteWorkspace(ctx: ReturnType<typeof createMockContext>, confirmSlug?: string) {
  return workspaceResolvers.Mutation.deleteWorkspace(
    {} as never,
    { id: 'ws1', confirmSlug },
    ctx as never,
  );
}

describe('workspace resolvers', () => {
  describe('deleteWorkspace', () => {
    it('deletes nothing when confirmSlug does not match', async () => {
      const ctx = createMockContext();
      await expect(deleteWorkspace(ctx, 'other')).rejects.toThrow('confirmSlug does not match');
      expect(ctx.prisma.workspace.update).not.toHaveBeenCalled();
    });

    it('soft-deletes when confirmSlug matches', async () => {
      const ctx = createMockContext();
      vi.spyOn(console, 'log').mockImplementation(() => {});
      await expect(deleteWorkspace(ctx, 'mail')).resolves.toBe(true);
      const { data } = ctx.prisma.workspace.update.mock.calls[0][0];
      expect(data.deletedAt).toBeInstanceOf(Date);
      expect(data.slug).toMatch(/^mail-deleted-\d+$/);
    });

    it('still deletes without confirmSlug', async () => {
      const ctx = createMockContext();
      vi.spyOn(console, 'log').mockImplementation(() => {});
      await expect(deleteWorkspace(ctx)).resolves.toBe(true);
    });
  });

  describe('workspaces', () => {
    it('reports the role from the membership it loaded', async () => {
      const ctx = createMockContext();
      ctx.prisma.workspaceMembership.findMany.mockResolvedValue([
        { role: 'MEMBER', workspace: WORKSPACE },
        { role: 'OWNER', workspace: { ...WORKSPACE, id: 'ws2', deletedAt: new Date() } },
      ]);
      const [workspace, ...rest] = await workspaceResolvers.Query.workspaces(
        {} as never,
        {},
        ctx as never,
      );
      expect(rest).toEqual([]);
      const role = await workspaceResolvers.Workspace.role(workspace, {}, ctx as never);
      expect(role).toBe('MEMBER');
      expect(ctx.prisma.workspaceMembership.findUnique).not.toHaveBeenCalled();
    });
  });
});
