import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, fetchExchange } from 'urql';
import { parse } from 'graphql';
import { cacheExchange } from '@urql/exchange-graphcache';
import {
  invalidateGraphsForLinks,
  invalidateGraphsShowing,
  taskGraphKeys,
  type ChangedTaskLinks,
} from './task-graph-cache.js';
import {
  TaskGraphDocument,
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
  type TaskGraphQuery,
} from './__generated__/generated.js';

// Each graph shows its root and one task linked to it. Graph `t` is
// truncated, and in graph `p` the link is to a sub-task.
const LINKED_TASK: Record<string, string> = { a: 'shared', b: 'other', t: 'more', p: 'kid' };

function graph(rootTaskId: string): TaskGraphQuery {
  const otherId = LINKED_TASK[rootTaskId];
  const node = (id: string) => ({
    __typename: 'Task' as const,
    id,
    displayId: `ORCA-${id}`,
    title: id,
    status: TaskStatus.Todo,
    priority: TaskPriority.None,
    archivedAt: null,
  });
  return {
    taskGraph: {
      __typename: 'TaskGraph',
      rootTaskId,
      truncated: rootTaskId === 't',
      nodes: [node(rootTaskId), node(otherId)],
      edges: [
        rootTaskId === 'p'
          ? {
              __typename: 'TaskGraphEdge',
              id: `SUB_TASK:${otherId}`,
              kind: TaskGraphEdgeKind.SubTask,
              sourceTaskId: rootTaskId,
              targetTaskId: otherId,
            }
          : {
              __typename: 'TaskGraphEdge',
              id: `RELATES_TO:r-${rootTaskId}`,
              kind: TaskGraphEdgeKind.RelatesTo,
              sourceTaskId: rootTaskId,
              targetTaskId: otherId,
            },
      ],
    },
  };
}

// Stand-ins for the taskChanged and taskDeleted events. Each returns what the
// event would, and its update handler calls the helper as client.ts does,
// after graphcache has written the result. Built with parse() so codegen
// doesn't check them against the real schema.
const ChangeLinksDocument = parse(`
  mutation ChangeLinks($taskId: ID!, $links: [[ID!]!]!, $subTasks: SubTasks) {
    changeLinks(taskId: $taskId, links: $links, subTasks: $subTasks) {
      id
      relationships {
        id
        relatedTask {
          id
        }
      }
      parentId
      archivedAt
      subTasks {
        id
      }
    }
  }
`);

const DeleteDocument = parse(`
  mutation Delete($taskId: ID!) {
    delete(taskId: $taskId)
  }
`);

// Renames task `a`, to show that a task edit reaches the graph by itself.
const RenameDocument = parse(`
  mutation Rename {
    rename {
      id
      title
    }
  }
`);

/** A task's parent and sub-tasks, for an event that sends them. */
interface SubTaskFields {
  parentId: string | null;
  archivedAt?: string | null;
  subTasks: string[];
}

interface Variables {
  taskId?: string;
  links?: [string, string][];
  subTasks?: SubTaskFields;
}

// The app's client sends every operation as POST; a GET (variables in the
// URL) is read too, in case a client here leaves @urql/core's GET default on.
function requestOf(url: string, init?: RequestInit): { query: string; variables: Variables } {
  if (init?.body) return JSON.parse(String(init.body));
  const params = new URL(url).searchParams;
  return {
    query: params.get('query') ?? '',
    variables: JSON.parse(params.get('variables') ?? '{}'),
  };
}

function respond(query: string, variables: Variables) {
  if (query.includes('rename')) {
    return { __typename: 'Mutation', rename: { __typename: 'Task', id: 'a', title: 'Renamed' } };
  }
  if (query.includes('delete')) return { __typename: 'Mutation', delete: true };
  if (query.includes('changeLinks')) {
    return {
      __typename: 'Mutation',
      changeLinks: {
        __typename: 'Task',
        id: variables.taskId,
        relationships: (variables.links ?? []).map(([id, relatedTaskId]) => ({
          __typename: 'TaskRelationship',
          id,
          relatedTask: { __typename: 'Task', id: relatedTaskId },
        })),
        ...(variables.subTasks && {
          parentId: variables.subTasks.parentId,
          archivedAt: variables.subTasks.archivedAt ?? null,
          subTasks: variables.subTasks.subTasks.map((id) => ({ __typename: 'Task', id })),
        }),
      },
    };
  }
  return graph(variables.taskId!);
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const { query, variables } = requestOf(url, init);
  return new Response(JSON.stringify({ data: respond(query, variables) }), {
    headers: { 'content-type': 'application/json' },
  });
});

function makeClient() {
  return new Client({
    url: 'http://test/graphql',
    preferGetMethod: false,
    exchanges: [
      cacheExchange({
        keys: taskGraphKeys,
        updates: {
          Mutation: {
            changeLinks: (result, _args, cache) =>
              invalidateGraphsForLinks(cache, result.changeLinks as ChangedTaskLinks),
            delete: (_result, args, cache) => invalidateGraphsShowing(cache, args.taskId as string),
          },
        },
      }),
      fetchExchange,
    ],
  });
}

const vars = (taskId: string) => ({ taskId, depth: 2 });

async function loadAll(client: Client) {
  for (const taskId of Object.keys(LINKED_TASK)) {
    await client.query(TaskGraphDocument, vars(taskId)).toPromise();
  }
}

async function cached(client: Client, taskId: string) {
  const result = await client
    .query(TaskGraphDocument, vars(taskId), { requestPolicy: 'cache-only' })
    .toPromise();
  return result.data?.taskGraph ?? null;
}

/** Which of the cached graphs are still there after `change`. */
async function graphsKeptAfter(change: (client: Client) => Promise<unknown>) {
  const client = makeClient();
  await loadAll(client);
  await change(client);
  const kept = [];
  for (const taskId of Object.keys(LINKED_TASK)) {
    if (await cached(client, taskId)) kept.push(taskId);
  }
  return kept;
}

const changeLinks =
  (taskId: string, links: [string, string][], subTasks?: SubTaskFields) => (client: Client) =>
    client.mutation(ChangeLinksDocument, { taskId, links, subTasks }).toPromise();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('task graph cache', () => {
  it('shows a task edit without fetching the graph again', async () => {
    const client = makeClient();
    await client.query(TaskGraphDocument, vars('a')).toPromise();

    await client.mutation(RenameDocument, {}).toPromise();

    expect((await cached(client, 'a'))?.nodes[0].title).toBe('Renamed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps every graph when a task comes back with the links it had', async () => {
    expect(await graphsKeptAfter(changeLinks('a', [['r-a', 'shared']]))).toEqual([
      'a',
      'b',
      't',
      'p',
    ]);
  });

  it('keeps every graph when the changed task is in none of them', async () => {
    expect(await graphsKeptAfter(changeLinks('elsewhere', [['r-x', 'a2']]))).toEqual([
      'a',
      'b',
      't',
      'p',
    ]);
  });

  it('drops a graph that shows a link the task no longer has', async () => {
    expect(await graphsKeptAfter(changeLinks('shared', []))).toEqual(['b', 't', 'p']);
  });

  it('drops a graph when a new link joins two of its tasks', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('shared', [
          ['r-a', 'a'],
          ['r-new', 'a'],
        ]),
      ),
    ).toEqual(['b', 't', 'p']);
  });

  it('drops a graph when a task short of its depth gains a link', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('b', [
          ['r-b', 'other'],
          ['r-new', 'far-away'],
        ]),
      ),
    ).toEqual(['a', 't', 'p']);
  });

  it('keeps a truncated graph when a new link leads out of it', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('t', [
          ['r-t', 'more'],
          ['r-new', 'far-away'],
        ]),
      ),
    ).toEqual(['a', 'b', 't', 'p']);
  });

  it('keeps a graph with a sub-task link when the event sends no sub-task fields', async () => {
    expect(await graphsKeptAfter(changeLinks('kid', []))).toEqual(['a', 'b', 't', 'p']);
  });

  it('keeps a graph when a sub-task still has the parent it shows', async () => {
    const event = changeLinks('kid', [], { parentId: 'p', subTasks: [] });
    expect(await graphsKeptAfter(event)).toEqual(['a', 'b', 't', 'p']);
  });

  it('drops a graph when a sub-task it shows loses its parent or is archived', async () => {
    const moved = changeLinks('kid', [], { parentId: null, subTasks: [] });
    const archived = changeLinks('kid', [], { parentId: 'p', archivedAt: 'now', subTasks: [] });
    expect(await graphsKeptAfter(moved)).toEqual(['a', 'b', 't']);
    expect(await graphsKeptAfter(archived)).toEqual(['a', 'b', 't']);
  });

  it('drops a graph when one of its tasks becomes a sub-task of another', async () => {
    const event = changeLinks('a', [['r-a', 'shared']], { parentId: null, subTasks: ['shared'] });
    expect(await graphsKeptAfter(event)).toEqual(['b', 't', 'p']);
  });

  it('drops only the graphs that show a deleted task', async () => {
    const deleted = (client: Client) =>
      client.mutation(DeleteDocument, { taskId: 'shared' }).toPromise();
    expect(await graphsKeptAfter(deleted)).toEqual(['b', 't', 'p']);
  });
});
