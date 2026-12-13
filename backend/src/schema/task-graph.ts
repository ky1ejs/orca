import type { Prisma, PrismaClient, Task } from '../__generated__/prisma/client.js';
import type { QueryResolvers, TaskGraphEdgeKind } from '../__generated__/graphql.js';
import { requireTaskAccess } from '../auth/workspace.js';
import { invalidInput } from './errors.js';

const MAX_GRAPH_DEPTH = 3;
const MAX_GRAPH_NODES = 500;
/**
 * Links read from each edge source per hop. A busy task with more links than
 * this shows its oldest ones and the graph comes back marked truncated, so one
 * hub task can't make a single request read thousands of rows.
 */
export const EDGE_SCAN_LIMIT_PER_HOP = 2000;

interface GraphEdge {
  /** Unique across edge sources: the kind, then the source's own row id. */
  id: string;
  kind: TaskGraphEdgeKind;
  sourceTaskId: string;
  targetTaskId: string;
}

/**
 * One kind of link between tasks. Each method costs one query, whatever the
 * number of task ids, so a graph costs one query per source per hop.
 *
 * To draw another kind of link, add a source to EDGE_SOURCES and its kind to
 * TaskGraphEdgeKind in schema.graphql.
 */
interface EdgeSource {
  /** Links with at least one end in `taskIds`. Returns at most `take`. */
  touching(
    prisma: PrismaClient,
    workspaceId: string,
    taskIds: string[],
    take: number,
  ): Promise<GraphEdge[]>;
  /** Links with both ends in `taskIds`. Returns at most `take`. */
  within(
    prisma: PrismaClient,
    workspaceId: string,
    taskIds: string[],
    take: number,
  ): Promise<GraphEdge[]>;
}

async function findRelationshipEdges(
  prisma: PrismaClient,
  where: Prisma.TaskRelationshipWhereInput,
  take: number,
): Promise<GraphEdge[]> {
  const rows = await prisma.taskRelationship.findMany({
    where,
    select: { id: true, type: true, sourceTaskId: true, targetTaskId: true },
    // Oldest first, with the id as a tie-break, so a truncated graph keeps the
    // same links from one request to the next.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take,
  });
  return rows.map((r) => {
    // TaskGraphEdgeKind starts with every TaskRelationshipType value.
    const kind = r.type as TaskGraphEdgeKind;
    return {
      id: `${kind}:${r.id}`,
      kind,
      sourceTaskId: r.sourceTaskId,
      targetTaskId: r.targetTaskId,
    };
  });
}

const taskRelationshipEdges: EdgeSource = {
  touching: (prisma, workspaceId, taskIds, take) =>
    findRelationshipEdges(
      prisma,
      { workspaceId, OR: [{ sourceTaskId: { in: taskIds } }, { targetTaskId: { in: taskIds } }] },
      take,
    ),
  within: (prisma, workspaceId, taskIds, take) =>
    findRelationshipEdges(
      prisma,
      { workspaceId, sourceTaskId: { in: taskIds }, targetTaskId: { in: taskIds } },
      take,
    ),
};

async function findSubTaskEdges(
  prisma: PrismaClient,
  where: Prisma.TaskWhereInput,
  take: number,
): Promise<GraphEdge[]> {
  const rows = await prisma.task.findMany({
    // Archived tasks are left out of a parent's sub-tasks, as in Task.subTasks.
    where: { AND: [where, { parentId: { not: null }, archivedAt: null }] },
    select: { id: true, parentId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take,
  });
  // A task has one parent, so the sub-task's id identifies the link.
  return rows.map((r) => ({
    id: `SUB_TASK:${r.id}`,
    kind: 'SUB_TASK' as TaskGraphEdgeKind,
    sourceTaskId: r.parentId!,
    targetTaskId: r.id,
  }));
}

/** Parent to sub-task, from Task.parentId. */
const subTaskEdges: EdgeSource = {
  touching: (prisma, workspaceId, taskIds, take) =>
    findSubTaskEdges(
      prisma,
      { workspaceId, OR: [{ id: { in: taskIds } }, { parentId: { in: taskIds } }] },
      take,
    ),
  within: (prisma, workspaceId, taskIds, take) =>
    findSubTaskEdges(prisma, { workspaceId, id: { in: taskIds }, parentId: { in: taskIds } }, take),
};

const EDGE_SOURCES: EdgeSource[] = [taskRelationshipEdges, subTaskEdges];

/**
 * Reads every source, asking each for one link more than the limit so a
 * source that hit it can be told apart from one that had exactly that many.
 */
async function readEdges(
  read: (source: EdgeSource, take: number) => Promise<GraphEdge[]>,
): Promise<{ edges: GraphEdge[]; truncated: boolean }> {
  const results = await Promise.all(
    EDGE_SOURCES.map((source) => read(source, EDGE_SCAN_LIMIT_PER_HOP + 1)),
  );
  return {
    edges: results.flatMap((r) => r.slice(0, EDGE_SCAN_LIMIT_PER_HOP)),
    truncated: results.some((r) => r.length > EDGE_SCAN_LIMIT_PER_HOP),
  };
}

/**
 * Walks out from the root one hop at a time (breadth first), so every task is
 * found at its shortest distance from the root. Costs one query per edge
 * source per hop, then one for links among the last hop's tasks and one for
 * the tasks themselves, run together.
 */
async function buildTaskGraph(prisma: PrismaClient, root: Task, depth: number, maxNodes: number) {
  const { workspaceId } = root;
  const depthById = new Map<string, number>([[root.id, 0]]);
  const edges = new Map<string, GraphEdge>();
  let truncated = false;

  const keepEdgesBetweenKnownTasks = (found: GraphEdge[]) => {
    for (const edge of found) {
      if (depthById.has(edge.sourceTaskId) && depthById.has(edge.targetTaskId)) {
        edges.set(edge.id, edge);
      }
    }
  };

  let frontier = [root.id];
  // Once the graph is full, a further hop can add no tasks, so the walk stops.
  for (let hop = 1; hop <= depth && frontier.length > 0 && !truncated; hop++) {
    const found = await readEdges((source, take) =>
      source.touching(prisma, workspaceId, frontier, take),
    );
    truncated = found.truncated;

    const next: string[] = [];
    for (const edge of found.edges) {
      for (const taskId of [edge.sourceTaskId, edge.targetTaskId]) {
        if (depthById.has(taskId)) continue;
        if (depthById.size >= maxNodes) {
          truncated = true;
          continue;
        }
        depthById.set(taskId, hop);
        next.push(taskId);
      }
    }
    keepEdgesBetweenKnownTasks(found.edges);
    frontier = next;
  }

  // Links between two tasks of the last hop were never read, because the walk
  // stopped before reading that hop's links. A link from the last hop to an
  // earlier one was read with the earlier hop.
  const [lastHopEdges, tasks] = await Promise.all([
    frontier.length > 1
      ? readEdges((source, take) => source.within(prisma, workspaceId, frontier, take))
      : null,
    prisma.task.findMany({ where: { id: { in: [...depthById.keys()] }, workspaceId } }),
  ]);
  if (lastHopEdges) {
    truncated ||= lastHopEdges.truncated;
    keepEdgesBetweenKnownTasks(lastHopEdges.edges);
  }

  // A task deleted while the graph was read comes back missing; drop its links.
  const nodes = tasks.sort(
    (a, b) => depthById.get(a.id)! - depthById.get(b.id)! || a.displayId.localeCompare(b.displayId),
  );
  const present = new Set(nodes.map((n) => n.id));
  const keptEdges = [...edges.values()].filter(
    (e) => present.has(e.sourceTaskId) && present.has(e.targetTaskId),
  );

  return { rootTaskId: root.id, nodes, edges: keptEdges, truncated };
}

function requireIntInRange(name: string, value: number, max: number) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw invalidInput(`${name} must be a whole number from 1 to ${max}`);
  }
}

export const taskGraphQueryResolvers = {
  taskGraph: async (_parent, { taskId, depth, maxNodes }, context) => {
    requireIntInRange('depth', depth, MAX_GRAPH_DEPTH);
    requireIntInRange('maxNodes', maxNodes, MAX_GRAPH_NODES);

    const { task } = await requireTaskAccess(context.prisma, taskId, context.userId);
    return buildTaskGraph(context.prisma, task, depth, maxNodes);
  },
} satisfies Pick<QueryResolvers, 'taskGraph'>;
