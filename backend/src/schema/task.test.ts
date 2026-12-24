import { createLoaders } from '../loaders.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskStatus } from '../__generated__/graphql.js';
import { taskResolvers } from './task.js';
import { setMailer } from '../notifications/mailer.js';
import { withChangeFeed } from '../test-support/transactions.js';

const WORKSPACE = {
  id: 'ws1',
  name: 'Personal',
  slug: 'personal',
  taskCounter: 0,
  createdById: 'user1',
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const PROJECT = {
  id: 'p1',
  name: 'Test Project',
  workspaceId: 'ws1',
  workspace: WORKSPACE,
};

const MEMBERSHIP = {
  id: 'mem1',
  workspaceId: 'ws1',
  userId: 'user1',
  role: 'OWNER' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function createMockContext() {
  const prisma = {
    task: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ parent: null, archivedAt: null }),
      create: vi.fn(),
      update: vi.fn(),
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
    },
    project: {
      findUnique: vi.fn().mockResolvedValue(PROJECT),
      findUniqueOrThrow: vi.fn().mockResolvedValue(PROJECT),
    },
    workspace: {
      findUnique: vi.fn().mockResolvedValue(WORKSPACE),
      update: vi.fn().mockResolvedValue({ ...WORKSPACE, taskCounter: 1 }),
    },
    workspaceMembership: {
      findUnique: vi.fn().mockResolvedValue(MEMBERSHIP),
    },
    user: {
      findUnique: vi.fn(),
    },
    label: {
      findMany: vi.fn(),
    },
    auditEvent: {
      create: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma)),
  };
  withChangeFeed(prisma);
  const loaders = {
    userById: { load: vi.fn(), clear: vi.fn() },
    projectById: { load: vi.fn().mockResolvedValue(PROJECT), clear: vi.fn() },
    initiativeById: { load: vi.fn(), clear: vi.fn() },
    workspaceById: { load: vi.fn(), clear: vi.fn() },
    taskById: { load: vi.fn(), clear: vi.fn() },
    subTasksByParentId: { load: vi.fn().mockResolvedValue([]), clear: vi.fn() },
    labelsByTaskId: { load: vi.fn().mockResolvedValue([]), clear: vi.fn() },
    attachmentsByTaskId: { clear: vi.fn() },
    pullRequestsByTaskId: { load: vi.fn().mockResolvedValue([]), clear: vi.fn() },
    tasksByProjectId: { load: vi.fn(), clear: vi.fn() },
    projectsByInitiativeId: { load: vi.fn(), clear: vi.fn() },
  };
  return {
    prisma,
    pubsub: {
      publish: vi.fn(),
      subscribe: vi.fn(),
    },
    userId: 'user1',
    loaders,
  };
}

describe('task resolvers', () => {
  describe('Query', () => {
    it('task returns a single task by id with access check', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task 1',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);

      const result = await taskResolvers.Query.task({} as never, { id: '1' }, ctx as never);
      expect(result).toEqual(task);
      expect(ctx.prisma.task.findUnique).toHaveBeenCalledWith({
        where: { id: '1' },
      });
    });

    it('task throws NOT_FOUND for non-member', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task 1',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.workspaceMembership.findUnique.mockResolvedValue(null);

      await expect(
        taskResolvers.Query.task({} as never, { id: '1' }, ctx as never),
      ).rejects.toThrow('Task not found');
    });
  });

  describe('Mutation', () => {
    it('createTask creates with default status, workspaceId, displayId, and publishes', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'New Task',
        status: 'TODO',
        projectId: 'p1',
        workspaceId: 'ws1',
        sequenceNumber: 1,
        displayId: 'PERSONAL-1',
      };
      ctx.prisma.task.create.mockResolvedValue(task);

      const result = await taskResolvers.Mutation.createTask(
        {} as never,
        { input: { title: 'New Task', projectId: 'p1', workspaceId: 'ws1' } },
        ctx as never,
      );
      expect(result).toEqual(task);
      expect(ctx.prisma.workspace.update).toHaveBeenCalledWith({
        where: { id: 'ws1' },
        data: { taskCounter: { increment: 1 } },
      });
      expect(ctx.prisma.task.create).toHaveBeenCalledWith({
        data: {
          title: 'New Task',
          description: undefined,
          status: 'TODO',
          priority: 'NONE',
          projectId: 'p1',
          workspaceId: 'ws1',
          sequenceNumber: 1,
          displayId: 'PERSONAL-1',
        },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', task);
    });

    it('createTask creates with specified status', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'New Task',
        status: 'IN_PROGRESS',
        projectId: 'p1',
        workspaceId: 'ws1',
        sequenceNumber: 1,
        displayId: 'PERSONAL-1',
      };
      ctx.prisma.task.create.mockResolvedValue(task);

      const result = await taskResolvers.Mutation.createTask(
        {} as never,
        {
          input: {
            title: 'New Task',
            status: TaskStatus.IN_PROGRESS,
            projectId: 'p1',
            workspaceId: 'ws1',
          },
        },
        ctx as never,
      );
      expect(result).toEqual(task);
      expect(ctx.prisma.task.create).toHaveBeenCalledWith({
        data: {
          title: 'New Task',
          description: undefined,
          status: 'IN_PROGRESS',
          priority: 'NONE',
          projectId: 'p1',
          workspaceId: 'ws1',
          sequenceNumber: 1,
          displayId: 'PERSONAL-1',
        },
      });
    });

    it('createTask creates without projectId (inbox task)', async () => {
      const ctx = createMockContext();
      const task = {
        id: '2',
        title: 'Inbox Task',
        status: 'TODO',
        projectId: null,
        workspaceId: 'ws1',
        sequenceNumber: 1,
        displayId: 'PERSONAL-1',
      };
      ctx.prisma.task.create.mockResolvedValue(task);

      const result = await taskResolvers.Mutation.createTask(
        {} as never,
        { input: { title: 'Inbox Task', workspaceId: 'ws1' } },
        ctx as never,
      );
      expect(result).toEqual(task);
      expect(ctx.prisma.task.create).toHaveBeenCalledWith({
        data: {
          title: 'Inbox Task',
          description: undefined,
          status: 'TODO',
          priority: 'NONE',
          projectId: null,
          workspaceId: 'ws1',
          sequenceNumber: 1,
          displayId: 'PERSONAL-1',
        },
      });
      // Should not have tried to look up a project
      expect(ctx.prisma.project.findUnique).not.toHaveBeenCalled();
    });

    it('updateTask updates and publishes', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Updated',
        status: 'DONE',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.task.update.mockResolvedValue(task);

      const result = await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { title: 'Updated', status: TaskStatus.DONE } },
        ctx as never,
      );
      expect(result).toEqual(task);
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', task);
    });

    describe('guarded updates', () => {
      const STORED_AT = new Date('2026-12-14T06:00:00.000Z');
      const TASK = { id: '1', title: 'T', description: 'old', workspaceId: 'ws1', metadata: {} };

      function setUp() {
        const ctx = createMockContext();
        ctx.prisma.task.findUnique.mockResolvedValue(TASK);
        ctx.prisma.$queryRaw.mockResolvedValue([{ updatedAt: STORED_AT }]);
        ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ ...TASK, description: 'old\nnew' });
        return ctx;
      }

      it('descriptionAppend appends under the row lock and records it', async () => {
        const ctx = setUp();
        const result = await taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: { descriptionAppend: 'new' } },
          ctx as never,
        );
        expect(ctx.prisma.$transaction).toHaveBeenCalled();
        expect(ctx.prisma.$queryRaw.mock.calls[0][0].join('?')).toMatch(/FOR UPDATE/);
        expect(ctx.prisma.$executeRaw.mock.calls[0]).toContain('new');
        // Nothing but the append changes, so no other update runs.
        expect(ctx.prisma.task.update).not.toHaveBeenCalled();
        expect(result).toMatchObject({ description: 'old\nnew' });
        expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', result);
        expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            changes: [{ field: 'descriptionAppended', oldValue: null, newValue: 'new' }],
          }),
        });
      });

      it('ifUpdatedAt refuses a stale copy before changing anything', async () => {
        const ctx = setUp();
        await expect(
          taskResolvers.Mutation.updateTask(
            {} as never,
            {
              id: '1',
              input: { title: 'Mine', ifUpdatedAt: new Date(STORED_AT.getTime() - 1) },
            },
            ctx as never,
          ),
        ).rejects.toMatchObject({ extensions: { code: 'CONFLICT' } });
        expect(ctx.prisma.task.update).not.toHaveBeenCalled();
        expect(ctx.pubsub.publish).not.toHaveBeenCalled();
      });

      it('ifUpdatedAt lets a current copy through', async () => {
        const ctx = setUp();
        ctx.prisma.task.update.mockResolvedValue({ ...TASK, title: 'Mine' });
        const result = await taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: { title: 'Mine', ifUpdatedAt: new Date(STORED_AT) } },
          ctx as never,
        );
        expect(result).toMatchObject({ title: 'Mine' });
      });

      it('metadata merges key by key and audits each key', async () => {
        const ctx = setUp();
        ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ ...TASK, metadata: { a: '1' } });
        ctx.prisma.task.update.mockImplementation(({ data }) =>
          Promise.resolve({ ...TASK, ...data }),
        );
        const result = await taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: { metadata: [{ key: 'b', value: '2' }] } },
          ctx as never,
        );
        expect(ctx.prisma.task.update).toHaveBeenCalledWith({
          where: { id: '1' },
          data: { metadata: { a: '1', b: '2' } },
        });
        expect(result).toMatchObject({ metadata: { a: '1', b: '2' } });
        expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            changes: [{ field: 'metadata', oldValue: null, newValue: 'b=2' }],
          }),
        });
      });

      it('refuses bad metadata and description with descriptionAppend before touching the task', async () => {
        const ctx = setUp();
        await expect(
          taskResolvers.Mutation.updateTask(
            {} as never,
            { id: '1', input: { metadata: [{ key: 'bad key', value: 'x' }] } },
            ctx as never,
          ),
        ).rejects.toThrow(/Metadata key/);
        await expect(
          taskResolvers.Mutation.updateTask(
            {} as never,
            { id: '1', input: { description: 'x', descriptionAppend: 'y' } },
            ctx as never,
          ),
        ).rejects.toThrow(/together/);
        expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    it('updateTask changes projectId within the same workspace', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task 1',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      const targetProject = {
        id: 'p2',
        name: 'Other Project',
        workspaceId: 'ws1',
        workspace: WORKSPACE,
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.project.findUnique.mockResolvedValue(targetProject);
      ctx.prisma.task.update.mockResolvedValue({ ...task, projectId: 'p2' });

      const result = await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { projectId: 'p2' } },
        ctx as never,
      );
      expect(result.projectId).toBe('p2');
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { projectId: 'p2' },
      });
    });

    it('updateTask removes projectId with explicit null', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task 1',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.task.update.mockResolvedValue({ ...task, projectId: null });

      const result = await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { projectId: null } },
        ctx as never,
      );
      expect(result.projectId).toBeNull();
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { projectId: null },
      });
    });

    it('updateTask rejects cross-workspace project move', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task 1',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      const otherWorkspace = { ...WORKSPACE, id: 'ws2', slug: 'other' };
      const targetProject = {
        id: 'p3',
        name: 'Cross-WS Project',
        workspaceId: 'ws2',
        workspace: otherWorkspace,
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.project.findUnique.mockResolvedValue(targetProject);
      // membership check for target project's workspace
      ctx.prisma.workspaceMembership.findUnique
        .mockResolvedValueOnce(MEMBERSHIP) // task access
        .mockResolvedValueOnce(MEMBERSHIP) // task workspace not deleted
        .mockResolvedValueOnce(MEMBERSHIP); // project access

      await expect(
        taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: { projectId: 'p3' } },
          ctx as never,
        ),
      ).rejects.toThrow('Cannot move task to a project in a different workspace');
    });

    it('archiveTask sets archivedAt and publishes', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Test',
        projectId: 'p1',
        workspaceId: 'ws1',
      };
      const archivedTask = { ...task, archivedAt: new Date() };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.task.update.mockResolvedValue(archivedTask);

      const result = await taskResolvers.Mutation.archiveTask(
        {} as never,
        { id: '1' },
        ctx as never,
      );
      expect(result).toEqual(archivedTask);
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { archivedAt: expect.any(Date) },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', archivedTask);
    });

    it('createTask with assigneeId validates workspace membership', async () => {
      const ctx = createMockContext();
      ctx.prisma.workspaceMembership.findUnique
        .mockResolvedValueOnce(MEMBERSHIP) // requireProjectAccess - workspace membership
        .mockResolvedValueOnce(null); // assignee membership check (not a member)

      await expect(
        taskResolvers.Mutation.createTask(
          {} as never,
          {
            input: { title: 'Task', projectId: 'p1', workspaceId: 'ws1', assigneeId: 'nonmember' },
          },
          ctx as never,
        ),
      ).rejects.toThrow('Assignee must be a workspace member');
    });

    it('createTask with labelIds validates labels belong to workspace', async () => {
      const ctx = createMockContext();
      ctx.prisma.label.findMany.mockResolvedValue([]); // no matching labels

      await expect(
        taskResolvers.Mutation.createTask(
          {} as never,
          {
            input: { title: 'Task', projectId: 'p1', workspaceId: 'ws1', labelIds: ['bad-label'] },
          },
          ctx as never,
        ),
      ).rejects.toThrow('One or more labels do not belong to this workspace');
    });

    it('updateTask sets assigneeId', async () => {
      const ctx = createMockContext();
      const task = { id: '1', title: 'Task', projectId: 'p1', workspaceId: 'ws1' };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.task.update.mockResolvedValue({ ...task, assigneeId: 'user1' });

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { assigneeId: 'user1' } },
        ctx as never,
      );
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { assigneeId: 'user1' },
      });
    });

    describe('notification emails', () => {
      afterEach(() => setMailer(null));

      async function assign(options: {
        viaAgent?: boolean;
        before: string | null;
        input: Record<string, unknown>;
      }) {
        setMailer({ send: vi.fn() });
        const ctx = { ...createMockContext(), viaAgent: options.viaAgent };
        const create = vi.fn().mockResolvedValue({});
        Object.assign(ctx.prisma, { notificationEmail: { create } });
        const task = {
          id: '1',
          title: 'Task',
          projectId: 'p1',
          workspaceId: 'ws1',
          assigneeId: options.before,
        };
        ctx.prisma.task.findUnique.mockResolvedValue(task);
        ctx.prisma.task.update.mockResolvedValue({ ...task, ...options.input });

        await taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: options.input },
          ctx as never,
        );
        return create;
      }

      it('createTask queues an email for the assignee', async () => {
        setMailer({ send: vi.fn() });
        const ctx = createMockContext();
        const create = vi.fn().mockResolvedValue({});
        Object.assign(ctx.prisma, { notificationEmail: { create } });
        ctx.prisma.workspaceMembership.findUnique.mockResolvedValue(MEMBERSHIP);
        ctx.prisma.task.create.mockResolvedValue({
          id: '1',
          title: 'Task',
          projectId: 'p1',
          workspaceId: 'ws1',
          assigneeId: 'user2',
        });

        await taskResolvers.Mutation.createTask(
          {} as never,
          { input: { title: 'Task', projectId: 'p1', workspaceId: 'ws1', assigneeId: 'user2' } },
          ctx as never,
        );
        expect(create).toHaveBeenCalledWith({ data: { userId: 'user2', taskId: '1' } });
      });

      it('updateTask queues an email when an agent assigns the task', async () => {
        const create = await assign({
          viaAgent: true,
          before: null,
          input: { assigneeId: 'user1' },
        });
        expect(create).toHaveBeenCalledWith({ data: { userId: 'user1', taskId: '1' } });
      });

      it.each([
        [
          'the assignee is unchanged',
          { viaAgent: true, before: 'user1', input: { title: 'Renamed' } },
        ],
        [
          'a person assigns themselves in the app',
          { before: null, input: { assigneeId: 'user1' } },
        ],
      ])('updateTask queues nothing when %s', async (_name, options) => {
        expect(await assign(options)).not.toHaveBeenCalled();
      });
    });

    it('updateTask clears assigneeId with null', async () => {
      const ctx = createMockContext();
      const task = {
        id: '1',
        title: 'Task',
        projectId: 'p1',
        workspaceId: 'ws1',
        assigneeId: 'user1',
      };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.task.update.mockResolvedValue({ ...task, assigneeId: null });

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { assigneeId: null } },
        ctx as never,
      );
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { assigneeId: null },
      });
    });

    it('updateTask rejects non-member assignee', async () => {
      const ctx = createMockContext();
      const task = { id: '1', title: 'Task', projectId: 'p1', workspaceId: 'ws1' };
      ctx.prisma.task.findUnique.mockResolvedValue(task);
      ctx.prisma.workspaceMembership.findUnique
        .mockResolvedValueOnce(MEMBERSHIP) // requireTaskAccess membership check
        .mockResolvedValueOnce(null); // assignee membership check

      await expect(
        taskResolvers.Mutation.updateTask(
          {} as never,
          { id: '1', input: { assigneeId: 'nonmember' } },
          ctx as never,
        ),
      ).rejects.toThrow('Assignee must be a workspace member');
    });

    it('updateTask sets labelIds and moves updatedAt', async () => {
      const ctx = createMockContext();
      const task = { id: '1', title: 'Task', projectId: 'p1', workspaceId: 'ws1' };
      // First call: requireTaskAccess
      ctx.prisma.task.findUnique.mockResolvedValueOnce(task);
      // Second call: audit code fluent API for existing labels
      ctx.prisma.task.findUnique.mockReturnValueOnce({
        labels: vi.fn().mockResolvedValue([]),
      });
      ctx.prisma.label.findMany.mockResolvedValue([
        { id: 'l1', workspaceId: 'ws1', name: 'Bug' },
        { id: 'l2', workspaceId: 'ws1', name: 'Feature' },
      ]);
      ctx.prisma.task.update.mockResolvedValue(task);

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: '1', input: { labelIds: ['l1', 'l2'] } },
        ctx as never,
      );
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { labels: { set: [{ id: 'l1' }, { id: 'l2' }] }, updatedAt: expect.any(Date) },
      });
    });
  });

  describe('Task', () => {
    it('project resolves the parent project', async () => {
      const ctx = createMockContext();
      const project = { id: 'p1', name: 'Project 1' };
      ctx.loaders.projectById.load.mockResolvedValue(project);

      const result = await taskResolvers.Task.project(
        { projectId: 'p1' } as never,
        {},
        ctx as never,
      );
      expect(result).toEqual(project);
      expect(ctx.loaders.projectById.load).toHaveBeenCalledWith('p1');
    });

    it('project resolves null when projectId is null', async () => {
      const ctx = createMockContext();

      const result = await taskResolvers.Task.project(
        { projectId: null } as never,
        {},
        ctx as never,
      );
      expect(result).toBeNull();
      expect(ctx.loaders.projectById.load).not.toHaveBeenCalled();
    });

    it('assignee resolves null when no assigneeId', async () => {
      const ctx = createMockContext();

      const result = await taskResolvers.Task.assignee!(
        { assigneeId: null } as never,
        {},
        ctx as never,
      );
      expect(result).toBeNull();
    });

    it('assignee resolves the user when assigneeId is set', async () => {
      const ctx = createMockContext();
      const user = { id: 'user1', name: 'Test User', email: 'test@test.com' };
      ctx.loaders.userById.load.mockResolvedValue(user);

      const result = await taskResolvers.Task.assignee!(
        { assigneeId: 'user1' } as never,
        {},
        ctx as never,
      );
      expect(result).toEqual(user);
      expect(ctx.loaders.userById.load).toHaveBeenCalledWith('user1');
    });

    it('labels resolves via DataLoader', async () => {
      const ctx = createMockContext();
      const labels = [{ id: 'l1', name: 'Bug', color: '#FF0000' }];
      ctx.loaders.labelsByTaskId.load.mockResolvedValue(labels);

      const result = await taskResolvers.Task.labels!({ id: 'task1' } as never, {}, ctx as never);
      expect(result).toEqual(labels);
      expect(ctx.loaders.labelsByTaskId.load).toHaveBeenCalledWith('task1');
    });
  });

  describe('Subscription', () => {
    it('refreshes a subscribed viewer’s attachment list after each upload', async () => {
      const findMany = vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'a', taskId: 'task1' }])
        .mockResolvedValueOnce([
          { id: 'a', taskId: 'task1' },
          { id: 'b', taskId: 'task1' },
        ]);
      const loaders = createLoaders({ taskAttachment: { findMany } } as never);
      const read = () => loaders.attachmentsByTaskId.load('task1');
      expect(await read()).toEqual([]);
      for (const count of [1, 2]) {
        taskResolvers.Subscription.taskChanged.resolve({ id: 'task1' } as never, {}, {
          loaders,
        } as never);
        expect(await read()).toHaveLength(count);
      }
    });

    it('taskChanged.resolve clears stale PR and label loader entries for the task', () => {
      const ctx = createMockContext();
      const payload = { id: 'task1', workspaceId: 'ws1' };

      const result = taskResolvers.Subscription.taskChanged.resolve(
        payload as never,
        {} as never,
        ctx as never,
      );

      expect(ctx.loaders.pullRequestsByTaskId.clear).toHaveBeenCalledWith('task1');
      expect(ctx.loaders.labelsByTaskId.clear).toHaveBeenCalledWith('task1');
      expect(result).toBe(payload);
    });

    it('taskChanged.resolve clears the task, its parent and its sub-task list', () => {
      const ctx = createMockContext();
      const payload = { id: 'task1', workspaceId: 'ws1', parentId: 'parent1' };

      taskResolvers.Subscription.taskChanged.resolve(payload as never, {} as never, ctx as never);

      expect(ctx.loaders.subTasksByParentId.clear).toHaveBeenCalledWith('task1');
      expect(ctx.loaders.taskById.clear).toHaveBeenCalledWith('task1');
      expect(ctx.loaders.taskById.clear).toHaveBeenCalledWith('parent1');
    });
  });

  describe('sub-tasks', () => {
    const PARENT = {
      id: 'parent',
      displayId: 'PERSONAL-1',
      title: 'Parent',
      workspaceId: 'ws1',
      parentId: null,
      archivedAt: null,
    };
    const CHILD = {
      id: 'child',
      displayId: 'PERSONAL-2',
      title: 'Child',
      workspaceId: 'ws1',
      parentId: null,
      archivedAt: null,
    };

    function tasksById(
      ctx: ReturnType<typeof createMockContext>,
      tasks: Array<{ id: string; [field: string]: unknown }>,
    ) {
      const byId = new Map(tasks.map((t) => [t.id, t]));
      ctx.prisma.task.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
        Promise.resolve(byId.get(where.id) ?? null),
      );
    }

    it('createTask with parentId creates a sub-task and records it on both tasks', async () => {
      const ctx = createMockContext();
      tasksById(ctx, [PARENT]);
      const created = { ...CHILD, id: 'new', displayId: 'PERSONAL-3', parentId: 'parent' };
      ctx.prisma.task.create.mockResolvedValue(created);

      await taskResolvers.Mutation.createTask(
        {} as never,
        { input: { title: 'Child', workspaceId: 'ws1', parentId: 'parent' } },
        ctx as never,
      );

      expect(ctx.prisma.task.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ parentId: 'parent' }),
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', PARENT);
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'parent',
          changes: [{ field: 'subTaskAdded', oldValue: null, newValue: 'PERSONAL-3' }],
        }),
      });
    });

    it('createTask rejects a parent in another workspace', async () => {
      const ctx = createMockContext();
      tasksById(ctx, [{ ...PARENT, workspaceId: 'ws2' }]);

      await expect(
        taskResolvers.Mutation.createTask(
          {} as never,
          { input: { title: 'Child', workspaceId: 'ws1', parentId: 'parent' } },
          ctx as never,
        ),
      ).rejects.toThrow('Parent task not found in this workspace');
      expect(ctx.prisma.task.create).not.toHaveBeenCalled();
    });

    it('updateTask moves a task under a parent, locking the workspace first', async () => {
      const ctx = createMockContext();
      tasksById(ctx, [PARENT, CHILD]);
      ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ parent: null });
      const moved = { ...CHILD, parentId: 'parent' };
      ctx.prisma.task.update.mockResolvedValue(moved);

      const result = await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: 'child', input: { parentId: 'parent' } },
        ctx as never,
      );

      expect(result).toEqual(moved);
      expect(ctx.prisma.$executeRaw).toHaveBeenCalled();
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: 'child' },
        data: { parentId: 'parent' },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', moved);
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', PARENT);
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'child',
          changes: [{ field: 'parent', oldValue: null, newValue: 'PERSONAL-1' }],
        }),
      });
    });

    it('updateTask with parentId null makes a sub-task top-level and tells the old parent', async () => {
      const ctx = createMockContext();
      const child = { ...CHILD, parentId: 'parent' };
      tasksById(ctx, [PARENT, child]);
      ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ parent: PARENT });
      ctx.prisma.task.update.mockResolvedValue({ ...child, parentId: null });

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: 'child', input: { parentId: null } },
        ctx as never,
      );

      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: 'child' },
        data: { parentId: null },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', PARENT);
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'parent',
          changes: [{ field: 'subTaskRemoved', oldValue: 'PERSONAL-2', newValue: null }],
        }),
      });
    });

    it('updateTask with a parent change and ifUpdatedAt locks the workspace before the task', async () => {
      const ctx = createMockContext();
      const child = { ...CHILD, updatedAt: new Date(0) };
      tasksById(ctx, [PARENT, child]);
      ctx.prisma.$queryRaw.mockResolvedValue([{ updatedAt: new Date(0) }]);
      ctx.prisma.task.update.mockResolvedValue({ ...child, parentId: 'parent' });

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: 'child', input: { parentId: 'parent', ifUpdatedAt: new Date(0) } },
        ctx as never,
      );

      const workspaceLock = ctx.prisma.$executeRaw.mock.invocationCallOrder[0];
      const taskLock = ctx.prisma.$queryRaw.mock.invocationCallOrder[0];
      expect(ctx.prisma.$executeRaw.mock.calls[0][0].join('?')).toMatch(/"Workspace".*FOR UPDATE/);
      expect(ctx.prisma.$queryRaw.mock.calls[0][0].join('?')).toMatch(/FOR UPDATE/);
      expect(workspaceLock).toBeLessThan(taskLock);
      expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('updateTask leaves the parent alone when parentId is unchanged', async () => {
      const ctx = createMockContext();
      const child = { ...CHILD, parentId: 'parent' };
      tasksById(ctx, [PARENT, child]);
      ctx.prisma.task.update.mockResolvedValue(child);

      await taskResolvers.Mutation.updateTask(
        {} as never,
        { id: 'child', input: { parentId: 'parent', title: 'Child' } },
        ctx as never,
      );

      // Only the child is written, and no parent is announced as changed.
      expect(ctx.prisma.task.update).toHaveBeenCalledTimes(1);
      expect(ctx.pubsub.publish).toHaveBeenCalledTimes(1);
      expect(ctx.prisma.task.update).toHaveBeenCalledWith({
        where: { id: 'child' },
        data: { title: 'Child' },
      });
    });

    it('updateTask refuses to move a task under its own sub-task', async () => {
      const ctx = createMockContext();
      const grandchild = { ...CHILD, id: 'grandchild', parentId: 'child' };
      const child = { ...CHILD, parentId: 'parent' };
      tasksById(ctx, [PARENT, child, grandchild]);
      // The ancestor query finds the task being moved above the new parent.
      ctx.prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

      await expect(
        taskResolvers.Mutation.updateTask(
          {} as never,
          { id: 'parent', input: { parentId: 'grandchild' } },
          ctx as never,
        ),
      ).rejects.toThrow('A task cannot be moved under one of its own sub-tasks');
      expect(ctx.prisma.task.update).not.toHaveBeenCalled();
    });

    it('archiveTask detaches its sub-tasks and records it on each', async () => {
      const ctx = createMockContext();
      const child = { ...CHILD, parentId: 'parent' };
      const archived = { ...PARENT, archivedAt: new Date() };
      ctx.prisma.task.findUnique.mockResolvedValue(PARENT);
      ctx.prisma.task.update.mockResolvedValue(archived);
      ctx.prisma.task.updateManyAndReturn.mockResolvedValue([{ ...child, parentId: null }]);

      await taskResolvers.Mutation.archiveTask({} as never, { id: 'parent' }, ctx as never);

      expect(ctx.prisma.$executeRaw).toHaveBeenCalled();
      expect(ctx.prisma.task.updateManyAndReturn).toHaveBeenCalledWith({
        where: { parentId: 'parent' },
        data: { parentId: null },
      });
      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', { ...child, parentId: null });
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'child',
          changes: [{ field: 'parent', oldValue: 'PERSONAL-1', newValue: null }],
        }),
      });
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'parent',
          changes: [{ field: 'subTaskRemoved', oldValue: 'PERSONAL-2', newValue: null }],
        }),
      });
    });

    it('archiveTask on a sub-task tells its parent', async () => {
      const ctx = createMockContext();
      const child = { ...CHILD, parentId: 'parent' };
      const archived = { ...child, archivedAt: new Date() };
      ctx.prisma.task.findUnique.mockResolvedValue(child);
      ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ parent: PARENT });
      ctx.prisma.task.update.mockResolvedValue(archived);

      await taskResolvers.Mutation.archiveTask({} as never, { id: 'child' }, ctx as never);

      expect(ctx.pubsub.publish).toHaveBeenCalledWith('taskChanged', PARENT);
      expect(ctx.prisma.auditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: 'parent',
          changes: [{ field: 'subTaskRemoved', oldValue: 'PERSONAL-2', newValue: null }],
        }),
      });
    });

    it('updateTask refuses to move an archived task', async () => {
      const ctx = createMockContext();
      tasksById(ctx, [PARENT, CHILD]);
      ctx.prisma.task.findUniqueOrThrow.mockResolvedValue({ parent: null, archivedAt: new Date() });

      await expect(
        taskResolvers.Mutation.updateTask(
          {} as never,
          { id: 'child', input: { parentId: 'parent' } },
          ctx as never,
        ),
      ).rejects.toThrow('An archived task cannot be moved');
      expect(ctx.prisma.task.update).not.toHaveBeenCalled();
    });

    it('subTasks and parent resolve through loaders, hiding an archived parent', async () => {
      const ctx = createMockContext();
      ctx.loaders.subTasksByParentId.load.mockResolvedValue([CHILD]);
      ctx.loaders.taskById.load.mockResolvedValueOnce(PARENT);
      ctx.loaders.taskById.load.mockResolvedValueOnce({ ...PARENT, archivedAt: new Date() });
      const child = { ...CHILD, parentId: 'parent' };

      expect(await taskResolvers.Task.subTasks(PARENT as never, {}, ctx as never)).toEqual([CHILD]);
      expect(await taskResolvers.Task.parent(child as never, {}, ctx as never)).toEqual(PARENT);
      expect(await taskResolvers.Task.parent(child as never, {}, ctx as never)).toBeNull();
      expect(await taskResolvers.Task.parent(CHILD as never, {}, ctx as never)).toBeNull();
    });
  });
});
