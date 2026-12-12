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

// Each graph shows its root and one task linked to it. Graph `t` is truncated.
const LINKED_TASK: Record<string, string> = { a: 'shared', b: 'other', t: 'more' };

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
    __typename: 'Query',
    taskGraph: {
      __typename: 'TaskGraph',
      rootTaskId,
      truncated: rootTaskId === 't',
      nodes: [node(rootTaskId), node(otherId)],
      edges: [
        {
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
  mutation ChangeLinks($taskId: ID!, $links: [[ID!]!]!) {
    changeLinks(taskId: $taskId, links: $links) {
      id
      relationships {
        id
        relatedTask {
          id
        }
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

interface Variables {
  taskId?: string;
  links?: [string, string][];
}

// urql sends queries as GET (variables in the URL) and mutations as POST.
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

const changeLinks = (taskId: string, links: [string, string][]) => (client: Client) =>
  client.mutation(ChangeLinksDocument, { taskId, links }).toPromise();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockClear();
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
    expect(await graphsKeptAfter(changeLinks('a', [['r-a', 'shared']]))).toEqual(['a', 'b', 't']);
  });

  it('keeps every graph when the changed task is in none of them', async () => {
    expect(await graphsKeptAfter(changeLinks('elsewhere', [['r-x', 'a2']]))).toEqual([
      'a',
      'b',
      't',
    ]);
  });

  it('drops a graph that shows a link the task no longer has', async () => {
    expect(await graphsKeptAfter(changeLinks('shared', []))).toEqual(['b', 't']);
  });

  it('drops a graph when a new link joins two of its tasks', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('shared', [
          ['r-a', 'a'],
          ['r-new', 'a'],
        ]),
      ),
    ).toEqual(['b', 't']);
  });

  it('drops a graph when a task short of its depth gains a link', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('b', [
          ['r-b', 'other'],
          ['r-new', 'far-away'],
        ]),
      ),
    ).toEqual(['a', 't']);
  });

  it('keeps a truncated graph when a new link leads out of it', async () => {
    expect(
      await graphsKeptAfter(
        changeLinks('t', [
          ['r-t', 'more'],
          ['r-new', 'far-away'],
        ]),
      ),
    ).toEqual(['a', 'b', 't']);
  });

  it('drops only the graphs that show a deleted task', async () => {
    const deleted = (client: Client) =>
      client.mutation(DeleteDocument, { taskId: 'shared' }).toPromise();
    expect(await graphsKeptAfter(deleted)).toEqual(['b', 't']);
  });
});
