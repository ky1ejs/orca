import { describe, expect, it, vi } from 'vitest';
import { GraphQLError } from 'graphql';
import { EDGE_SCAN_LIMIT_PER_HOP, taskGraphQueryResolvers } from './task-graph.js';

type RelType = 'BLOCKS' | 'RELATES_TO' | 'DUPLICATES' | 'CREATED_FROM';

interface FakeTask {
  id: string;
  displayId: string;
  title: string;
  workspaceId: string;
  status: 'TODO';
  priority: 'NONE';
  archivedAt: Date | null;
  parentId?: string;
}

interface FakeRel {
  id: string;
  type: RelType;
  sourceTaskId: string;
  targetTaskId: string;
  workspaceId: string;
  createdAt: Date;
}

function task(n: number, workspaceId = 'ws1'): FakeTask {
  return {
    id: `t${n}`,
    displayId: `ORCA-${String(n).padStart(4, '0')}`,
    title: `Task ${n}`,
    workspaceId,
    status: 'TODO',
    priority: 'NONE',
    archivedAt: null,
  };
}

/**
 * A Prisma stand-in that applies the where clauses the graph builder sends,
 * so tests check which tasks and links come back rather than which calls
 * were made.
 */
function createContext(tasks: FakeTask[], links: [string, RelType, string][]) {
  const rels: FakeRel[] = links.map(([sourceTaskId, type, targetTaskId], i) => ({
    id: `r${i}`,
    type,
    sourceTaskId,
    targetTaskId,
    workspaceId: tasks.find((t) => t.id === sourceTaskId)?.workspaceId ?? 'ws1',
    createdAt: new Date(2026, 0, 1, 0, 0, i),
  }));

  type InFilter = { in: string[] };
  type RelWhere = {
    workspaceId: string;
    OR?: [{ sourceTaskId: InFilter }, { targetTaskId: InFilter }];
    sourceTaskId?: InFilter;
    targetTaskId?: InFilter;
  };

  const relFindMany = vi.fn(async ({ where, take }: { where: RelWhere; take: number }) => {
    const matches = rels.filter((r) => {
      if (r.workspaceId !== where.workspaceId) return false;
      if (where.OR) {
        const ids = where.OR[0].sourceTaskId.in;
        return ids.includes(r.sourceTaskId) || ids.includes(r.targetTaskId);
      }
      return (
        where.sourceTaskId!.in.includes(r.sourceTaskId) &&
        where.targetTaskId!.in.includes(r.targetTaskId)
      );
    });
    return matches
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, take)
      .map(({ id, type, sourceTaskId, targetTaskId }) => ({
        id,
        type,
        sourceTaskId,
        targetTaskId,
      }));
  });

  const taskRows = vi.fn(async ({ where }: { where: { id: InFilter; workspaceId: string } }) =>
    tasks.filter((t) => where.id.in.includes(t.id) && t.workspaceId === where.workspaceId),
  );

  // Sub-task links: tasks with a parent, scoped by the first AND clause.
  type SubTaskScope = {
    workspaceId: string;
    OR?: [{ id: InFilter }, { parentId: InFilter }];
    id?: InFilter;
    parentId?: InFilter;
  };
  const subTaskRows = vi.fn(
    async ({
      where,
      take,
    }: {
      where: { AND: [SubTaskScope, { parentId?: { not: null }; archivedAt?: null }] };
      take: number;
    }) => {
      const [scope, kept] = where.AND;
      return tasks
        .filter((t) => {
          if (t.workspaceId !== scope.workspaceId) return false;
          // Applies only the filters the builder asks for, so a dropped one shows up.
          if (kept.parentId && !t.parentId) return false;
          if (kept.archivedAt === null && t.archivedAt) return false;
          if (!t.parentId) return false;
          if (scope.OR) {
            const ids = scope.OR[0].id.in;
            return ids.includes(t.id) || ids.includes(t.parentId);
          }
          return scope.id!.in.includes(t.id) && scope.parentId!.in.includes(t.parentId);
        })
        .slice(0, take)
        .map(({ id, parentId }) => ({ id, parentId }));
    },
  );

  const prisma = {
    task: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          tasks.find((t) => t.id === where.id) ?? null,
      ),
      findMany: vi.fn((args: { where: object }) =>
        'AND' in args.where ? subTaskRows(args as never) : taskRows(args as never),
      ),
    },
    taskRelationship: { findMany: relFindMany },
    workspaceMembership: {
      findUnique: vi.fn(
        async ({ where }: { where: { workspaceId_userId: { workspaceId: string } } }) =>
          where.workspaceId_userId.workspaceId === 'ws1'
            ? { id: 'm1', workspaceId: 'ws1', userId: 'user1', role: 'OWNER' }
            : null,
      ),
    },
    workspace: { findUnique: vi.fn(async () => ({ deletedAt: null })) },
  };

  return {
    prisma,
    reads: { taskRows, subTaskRows },
    userId: 'user1',
    pubsub: { publish: vi.fn(), subscribe: vi.fn() },
  };
}

async function graph(
  ctx: ReturnType<typeof createContext>,
  args: { taskId: string; depth?: number; maxNodes?: number },
) {
  return taskGraphQueryResolvers.taskGraph(
    {} as never,
    { depth: 2, maxNodes: 300, ...args } as never,
    ctx as never,
  );
}

/** Task ids in the order returned: by distance from the root, then display id. */
const nodeIds = (result: Awaited<ReturnType<typeof graph>>) => result.nodes.map((n) => n.id);
const edgeIds = (result: Awaited<ReturnType<typeof graph>>) => result.edges.map((e) => e.id).sort();

describe('Query.taskGraph', () => {
  it('returns the root and its direct links at depth 1, keeping link direction', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3), task(4)],
      [
        ['t1', 'BLOCKS', 't2'],
        ['t3', 'BLOCKS', 't1'],
        ['t2', 'RELATES_TO', 't4'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', depth: 1 });

    expect(result.rootTaskId).toBe('t1');
    expect(nodeIds(result)).toEqual(['t1', 't2', 't3']);
    expect(result.edges).toEqual([
      { id: 'BLOCKS:r0', kind: 'BLOCKS', sourceTaskId: 't1', targetTaskId: 't2' },
      { id: 'BLOCKS:r1', kind: 'BLOCKS', sourceTaskId: 't3', targetTaskId: 't1' },
    ]);
    expect(result.truncated).toBe(false);
  });

  it('places each task at its shortest distance and lists each link once', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3), task(4)],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t2', 'RELATES_TO', 't3'],
        ['t1', 'BLOCKS', 't3'],
        ['t3', 'DUPLICATES', 't4'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', depth: 3 });

    // t3 is linked to t1 directly, so it comes before t4 even though t2 also reaches it.
    expect(nodeIds(result)).toEqual(['t1', 't2', 't3', 't4']);
    expect(edgeIds(result)).toEqual([
      'BLOCKS:r2',
      'DUPLICATES:r3',
      'RELATES_TO:r0',
      'RELATES_TO:r1',
    ]);
  });

  it('includes links between two tasks of the last hop', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3), task(4)],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t1', 'RELATES_TO', 't3'],
        ['t2', 'BLOCKS', 't3'],
        ['t3', 'BLOCKS', 't4'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', depth: 1 });

    expect(nodeIds(result)).toEqual(['t1', 't2', 't3']);
    expect(edgeIds(result)).toEqual(['BLOCKS:r2', 'RELATES_TO:r0', 'RELATES_TO:r1']);
  });

  it('reads links once per hop however many tasks there are', async () => {
    const tasks = Array.from({ length: 101 }, (_, i) => task(i + 1));
    const links: [string, RelType, string][] = [];
    for (let i = 2; i <= 11; i++) links.push(['t1', 'RELATES_TO', `t${i}`]);
    for (let i = 12; i <= 101; i++) links.push([`t${2 + (i % 10)}`, 'BLOCKS', `t${i}`]);
    const ctx = createContext(tasks, links);

    const result = await graph(ctx, { taskId: 't1', depth: 2 });

    expect(result.nodes).toHaveLength(101);
    // Two hops, plus one read for links among the last hop's tasks.
    expect(ctx.prisma.taskRelationship.findMany).toHaveBeenCalledTimes(3);
    expect(ctx.reads.subTaskRows).toHaveBeenCalledTimes(3);
    expect(ctx.reads.taskRows).toHaveBeenCalledTimes(1);
  });

  it('stops at maxNodes, marks the graph truncated and drops links to left-out tasks', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3), task(4)],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t1', 'RELATES_TO', 't3'],
        ['t1', 'RELATES_TO', 't4'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', maxNodes: 3 });

    expect(nodeIds(result)).toEqual(['t1', 't2', 't3']);
    expect(edgeIds(result)).toEqual(['RELATES_TO:r0', 'RELATES_TO:r1']);
    expect(result.truncated).toBe(true);
  });

  it('stops walking once the graph is full', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3), task(4)],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t1', 'RELATES_TO', 't3'],
        ['t2', 'RELATES_TO', 't4'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', depth: 3, maxNodes: 2 });

    expect(nodeIds(result)).toEqual(['t1', 't2']);
    // The first hop filled the graph, so no later hop and no last-hop read run.
    expect(ctx.prisma.taskRelationship.findMany).toHaveBeenCalledTimes(1);
  });

  it('marks the graph truncated when a hop has more links than it reads', async () => {
    const count = EDGE_SCAN_LIMIT_PER_HOP + 1;
    const tasks = Array.from({ length: count + 1 }, (_, i) => task(i + 1));
    const links: [string, RelType, string][] = tasks
      .slice(1)
      .map((t) => ['t1', 'RELATES_TO', t.id]);
    const ctx = createContext(tasks, links);

    const result = await graph(ctx, { taskId: 't1', depth: 1, maxNodes: 500 });

    expect(result.truncated).toBe(true);
    expect(result.nodes).toHaveLength(500);
  });

  it('drops a task that was deleted while the graph was read, with its links', async () => {
    const ctx = createContext(
      [task(1), task(2), task(3)],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t1', 'RELATES_TO', 't3'],
      ],
    );
    ctx.reads.taskRows.mockImplementationOnce(async () => [{ ...task(1) }, { ...task(2) }]);

    const result = await graph(ctx, { taskId: 't1' });

    expect(nodeIds(result)).toEqual(['t1', 't2']);
    expect(edgeIds(result)).toEqual(['RELATES_TO:r0']);
  });

  it('draws sub-tasks as links from the parent, leaving out archived sub-tasks', async () => {
    const ctx = createContext(
      [
        task(1),
        { ...task(2), parentId: 't1' },
        { ...task(3), parentId: 't2' },
        { ...task(4), parentId: 't1', archivedAt: new Date() },
        task(5),
      ],
      [['t3', 'BLOCKS', 't5']],
    );

    const result = await graph(ctx, { taskId: 't2', depth: 1 });

    expect(nodeIds(result)).toEqual(['t2', 't1', 't3']);
    expect(result.edges).toEqual(
      expect.arrayContaining([
        { id: 'SUB_TASK:t2', kind: 'SUB_TASK', sourceTaskId: 't1', targetTaskId: 't2' },
        { id: 'SUB_TASK:t3', kind: 'SUB_TASK', sourceTaskId: 't2', targetTaskId: 't3' },
      ]),
    );
    expect(result.edges).toHaveLength(2);

    // From the parent, the archived sub-task t4 is one hop away but left out.
    const fromParent = await graph(ctx, { taskId: 't1', depth: 1 });
    expect(nodeIds(fromParent)).toEqual(['t1', 't2']);
    expect(edgeIds(fromParent)).toEqual(['SUB_TASK:t2']);
  });

  it('includes a sub-task link between two tasks of the last hop', async () => {
    const ctx = createContext(
      [task(1), task(2), { ...task(3), parentId: 't2' }],
      [
        ['t1', 'RELATES_TO', 't2'],
        ['t1', 'RELATES_TO', 't3'],
      ],
    );

    const result = await graph(ctx, { taskId: 't1', depth: 1 });

    expect(edgeIds(result)).toEqual(['RELATES_TO:r0', 'RELATES_TO:r1', 'SUB_TASK:t3']);
  });

  it.each([
    ['depth', { depth: 0 }],
    ['depth', { depth: 4 }],
    ['depth', { depth: 1.5 }],
    ['maxNodes', { maxNodes: 0 }],
    ['maxNodes', { maxNodes: 501 }],
  ])('rejects an out-of-range %s before reading anything', async (_name, args) => {
    const ctx = createContext([task(1)], []);

    await expect(graph(ctx, { taskId: 't1', ...args })).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(ctx.prisma.task.findUnique).not.toHaveBeenCalled();
  });

  it('answers not found for a task in a workspace the user is not in', async () => {
    const ctx = createContext([task(1, 'ws2')], []);

    const error = await graph(ctx, { taskId: 't1' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(GraphQLError);
    expect((error as GraphQLError).extensions.code).toBe('NOT_FOUND');
    expect(ctx.prisma.taskRelationship.findMany).not.toHaveBeenCalled();
  });
});
