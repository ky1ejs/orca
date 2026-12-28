import { describe, expect, it, vi } from 'vitest';
import { projectResolvers } from './project.js';
import { withChangeFeed, withTransactions } from '../test-support/transactions.js';

const WORKSPACE = {
  id: 'ws1',
  name: 'Personal',
  slug: 'personal',
  createdById: 'user1',
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const MEMBERSHIP = {
  id: 'mem1',
  workspaceId: 'ws1',
  userId: 'user1',
  role: 'MEMBER' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const INITIATIVE = {
  id: 'init1',
  name: 'Test Initiative',
  workspaceId: 'ws1',
  workspace: WORKSPACE,
};

function createMockContext() {
  return {
    prisma: withTransactions({
      project: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      auditEvent: { create: vi.fn() },
      task: {
        findMany: vi.fn(),
      },
      initiative: {
        findUnique: vi.fn().mockResolvedValue(INITIATIVE),
      },
      workspace: {
        findUnique: vi.fn().mockResolvedValue(WORKSPACE),
        findUniqueOrThrow: vi.fn().mockResolvedValue(WORKSPACE),
      },
      workspaceMembership: {
        findUnique: vi.fn().mockResolvedValue(MEMBERSHIP),
      },
    }),
    loaders: {
      tasksByProjectId: { load: vi.fn().mockResolvedValue([]), clear: vi.fn() },
      attachmentsByProjectId: { load: vi.fn().mockResolvedValue([]), clear: vi.fn() },
      workspaceById: { load: vi.fn().mockResolvedValue(WORKSPACE), clear: vi.fn() },
      initiativeById: { load: vi.fn().mockResolvedValue(INITIATIVE), clear: vi.fn() },
      projectById: { load: vi.fn(), clear: vi.fn() },
      userById: { load: vi.fn(), clear: vi.fn() },
      labelsByTaskId: { load: vi.fn(), clear: vi.fn() },
      pullRequestsByTaskId: { load: vi.fn(), clear: vi.fn() },
      projectsByInitiativeId: { load: vi.fn(), clear: vi.fn() },
    },
    pubsub: {
      publish: vi.fn(),
      subscribe: vi.fn(),
    },
    userId: 'user1',
  };
}

describe('project resolvers', () => {
  describe('Query', () => {
    it('project returns a single project by id with access check', async () => {
      const ctx = createMockContext();
      const project = { id: '1', name: 'Test', workspaceId: 'ws1', workspace: WORKSPACE };
      ctx.prisma.project.findUnique.mockResolvedValue(project);

      const result = await projectResolvers.Query.project({} as never, { id: '1' }, ctx as never);
      expect(result).toEqual(project);
      expect(ctx.prisma.project.findUnique).toHaveBeenCalledWith({
        where: { id: '1' },
        include: { workspace: true },
      });
    });

    it('project throws NOT_FOUND for non-member', async () => {
      const ctx = createMockContext();
      const project = {
        id: '1',
        name: 'Test',
        workspaceId: 'ws1',
        workspace: WORKSPACE,
      };
      ctx.prisma.project.findUnique.mockResolvedValue(project);
      ctx.prisma.workspaceMembership.findUnique.mockResolvedValue(null);

      await expect(
        projectResolvers.Query.project({} as never, { id: '1' }, ctx as never),
      ).rejects.toThrow('Project not found');
    });
  });

  describe('Mutation', () => {
    it('createProject creates with workspaceId and publishes', async () => {
      const ctx = createMockContext();
      const project = { id: '1', name: 'New Project', workspaceId: 'ws1' };
      ctx.prisma.project.create.mockResolvedValue(project);

      const result = await projectResolvers.Mutation.createProject(
        {} as never,
        { input: { name: 'New Project', workspaceId: 'ws1' } },
        ctx as never,
      );
      expect(result).toEqual(project);
      expect(ctx.prisma.project.create).toHaveBeenCalledWith({
        data: {
          name: 'New Project',
          description: undefined,
          defaultDirectory: null,
          workspaceId: 'ws1',
          initiativeId: null,
        },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', project);
    });

    it('createProject with initiativeId validates initiative belongs to workspace', async () => {
      const ctx = createMockContext();
      const project = {
        id: '1',
        name: 'New Project',
        workspaceId: 'ws1',
        initiativeId: 'init1',
      };
      ctx.prisma.project.create.mockResolvedValue(project);

      const result = await projectResolvers.Mutation.createProject(
        {} as never,
        { input: { name: 'New Project', workspaceId: 'ws1', initiativeId: 'init1' } },
        ctx as never,
      );
      expect(result).toEqual(project);
      expect(ctx.prisma.project.create).toHaveBeenCalledWith({
        data: {
          name: 'New Project',
          description: undefined,
          defaultDirectory: null,
          workspaceId: 'ws1',
          initiativeId: 'init1',
        },
      });
    });

    it('updateProject updates and publishes', async () => {
      const ctx = createMockContext();
      const project = { id: '1', name: 'Updated', workspaceId: 'ws1', workspace: WORKSPACE };
      ctx.prisma.project.findUnique.mockResolvedValue(project);
      ctx.prisma.project.update.mockResolvedValue(project);

      const result = await projectResolvers.Mutation.updateProject(
        {} as never,
        { id: '1', input: { name: 'Updated' } },
        ctx as never,
      );
      expect(result).toEqual(project);
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', project);
    });

    it.each([
      { from: null, done: true, writes: { completedAt: expect.any(Date) } },
      { from: new Date(5), done: false, writes: { completedAt: null } },
      { from: new Date(5), done: true, writes: {} },
      { from: null, done: false, writes: {} },
      { from: new Date(5), done: null, writes: {} },
      { from: new Date(5), done: undefined, writes: {} },
    ])('updateProject with done $done, completedAt $from writes $writes', async (row) => {
      const ctx = createMockContext();
      const project = {
        id: '1',
        name: 'P',
        workspaceId: 'ws1',
        workspace: WORKSPACE,
        completedAt: row.from,
      };
      ctx.prisma.project.findUnique.mockResolvedValue(project);
      ctx.prisma.project.update.mockResolvedValue(project);

      await projectResolvers.Mutation.updateProject(
        {} as never,
        { id: '1', input: { done: row.done } },
        ctx as never,
      );
      expect(ctx.prisma.project.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: row.writes,
      });
    });

    it('updateProject appends to the description under the row lock', async () => {
      const ctx = createMockContext();
      const project = { id: '1', name: 'P', workspaceId: 'ws1', workspace: WORKSPACE };
      const appended = { ...project, description: 'old\nnew' };
      ctx.prisma.project.findUnique.mockResolvedValue(project);
      const tx = withChangeFeed({
        $queryRaw: vi.fn().mockResolvedValue([{ updatedAt: new Date(5) }]),
        $executeRaw: vi.fn().mockResolvedValue(1),
        auditEvent: { create: vi.fn() },
        project: { update: vi.fn(), findUniqueOrThrow: vi.fn().mockResolvedValue(appended) },
      });
      Object.assign(ctx.prisma, {
        $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
      });

      const result = await projectResolvers.Mutation.updateProject(
        {} as never,
        { id: '1', input: { descriptionAppend: 'new', ifUpdatedAt: new Date(5) } },
        ctx as never,
      );
      expect(tx.$executeRaw.mock.calls[0]).toContain('new');
      expect(tx.project.update).not.toHaveBeenCalled();
      expect(result).toEqual(appended);
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', appended);
    });

    it('records checklist activity inside the transaction before publishing the project', async () => {
      const ctx = createMockContext();
      const before = { id: '1', workspaceId: 'ws1', workspace: WORKSPACE, doneWhen: [] };
      const doneWhen = [{ text: 'Pilot complete', met: true }];
      const after = { ...before, doneWhen };
      ctx.prisma.project.findUnique.mockResolvedValue(before);
      const tx = withChangeFeed({
        $queryRaw: vi.fn().mockResolvedValue([{ updatedAt: new Date(5) }]),
        project: {
          findUniqueOrThrow: vi.fn().mockResolvedValue(before),
          update: vi.fn().mockResolvedValue(after),
        },
        auditEvent: { create: vi.fn() },
      });
      let visibleToSubscribers = false;
      Object.assign(ctx.prisma, {
        $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => {
          const result = await work(tx);
          visibleToSubscribers = tx.auditEvent.create.mock.calls.length === 1;
          return result;
        }),
      });
      ctx.pubsub.publish.mockImplementation(() => expect(visibleToSubscribers).toBe(true));

      await projectResolvers.Mutation.updateProject(
        {} as never,
        { id: '1', input: { doneWhen } },
        ctx as never,
      );
      expect(tx.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          changes: [{ field: 'doneWhen', oldValue: '[]', newValue: JSON.stringify(doneWhen) }],
        }),
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', after);
    });

    it('updateProject refuses a stale ifUpdatedAt with CONFLICT', async () => {
      const ctx = createMockContext();
      ctx.prisma.project.findUnique.mockResolvedValue({
        id: '1',
        workspaceId: 'ws1',
        workspace: WORKSPACE,
      });
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ updatedAt: new Date(6) }]),
        project: { update: vi.fn() },
      };
      Object.assign(ctx.prisma, {
        $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
      });

      await expect(
        projectResolvers.Mutation.updateProject(
          {} as never,
          { id: '1', input: { name: 'Mine', ifUpdatedAt: new Date(5) } },
          ctx as never,
        ),
      ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
      expect(tx.project.update).not.toHaveBeenCalled();
    });

    it('archiveProject sets archivedAt and publishes', async () => {
      const ctx = createMockContext();
      const project = { id: '1', name: 'Test', workspaceId: 'ws1', workspace: WORKSPACE };
      const archivedProject = { ...project, archivedAt: new Date() };
      ctx.prisma.project.findUnique.mockResolvedValue(project);
      ctx.prisma.project.update.mockResolvedValue(archivedProject);

      const result = await projectResolvers.Mutation.archiveProject(
        {} as never,
        { id: '1' },
        ctx as never,
      );
      expect(result).toEqual(archivedProject);
      expect(ctx.prisma.project.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { archivedAt: expect.any(Date) },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('projectChanged', archivedProject);
    });
  });

  describe('Project', () => {
    it('tasks resolves non-archived project tasks', async () => {
      const ctx = createMockContext();
      const tasks = [{ id: '1', title: 'Task 1' }];
      ctx.loaders.tasksByProjectId.load.mockResolvedValue(tasks);

      const result = await projectResolvers.Project.tasks({ id: 'p1' } as never, {}, ctx as never);
      expect(result).toEqual(tasks);
      expect(ctx.loaders.tasksByProjectId.load).toHaveBeenCalledWith('p1');
    });

    it('workspace resolves parent workspace', async () => {
      const ctx = createMockContext();

      const result = await projectResolvers.Project.workspace(
        { workspaceId: 'ws1' } as never,
        {},
        ctx as never,
      );
      expect(result).toEqual(WORKSPACE);
      expect(ctx.loaders.workspaceById.load).toHaveBeenCalledWith('ws1');
    });

    it('initiative resolves parent initiative', async () => {
      const ctx = createMockContext();

      const result = await projectResolvers.Project.initiative!(
        { initiativeId: 'init1' } as never,
        {},
        ctx as never,
      );
      expect(result).toEqual(INITIATIVE);
      expect(ctx.loaders.initiativeById.load).toHaveBeenCalledWith('init1');
    });

    it('initiative resolves null when no initiativeId', async () => {
      const ctx = createMockContext();

      const result = await projectResolvers.Project.initiative!(
        { initiativeId: null } as never,
        {},
        ctx as never,
      );
      expect(result).toBeNull();
      expect(ctx.loaders.initiativeById.load).not.toHaveBeenCalled();
    });
  });

  describe('Subscription', () => {
    it('projectChanged.resolve clears stale tasks loader entry for the project', () => {
      const ctx = createMockContext();
      const payload = { id: 'p1', workspaceId: 'ws1' };

      const result = projectResolvers.Subscription.projectChanged.resolve(
        payload as never,
        {} as never,
        ctx as never,
      );

      expect(ctx.loaders.tasksByProjectId.clear).toHaveBeenCalledWith('p1');
      expect(result).toBe(payload);
    });
  });
});
