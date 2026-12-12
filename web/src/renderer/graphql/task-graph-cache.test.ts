import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, fetchExchange } from 'urql';
import { parse } from 'graphql';
import { cacheExchange } from '@urql/exchange-graphcache';
import { invalidateTaskGraphs, taskGraphKeys, taskLinksChanged } from './task-graph-cache.js';
import {
  TaskGraphDocument,
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
  type TaskGraphQuery,
} from './__generated__/generated.js';

// Two graphs share no tasks except as named here: a's graph shows `shared`,
// b's graph shows `other`.
const OTHER_TASK: Record<string, string> = { a: 'shared', b: 'other' };

function graph(rootTaskId: string, otherId: string): TaskGraphQuery {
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
      truncated: false,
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

// A stand-in mutation whose update runs the helper with the task it names.
// Built with parse() so codegen doesn't check it against the real schema.
const InvalidateDocument = parse(`
  mutation Invalidate($taskId: ID!) {
    invalidate(taskId: $taskId)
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

// urql sends queries as GET (variables in the URL) and mutations as POST.
function requestOf(
  url: string,
  init?: RequestInit,
): { query: string; variables: { taskId?: string } } {
  if (init?.body) return JSON.parse(String(init.body));
  const params = new URL(url).searchParams;
  return {
    query: params.get('query') ?? '',
    variables: JSON.parse(params.get('variables') ?? '{}'),
  };
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const { query, variables } = requestOf(url, init);
  const data = query.includes('rename')
    ? { __typename: 'Mutation', rename: { __typename: 'Task', id: 'a', title: 'Renamed' } }
    : query.includes('invalidate')
      ? { __typename: 'Mutation', invalidate: true }
      : graph(variables.taskId!, OTHER_TASK[variables.taskId!]);
  return new Response(JSON.stringify({ data }), {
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
            invalidate: (_result, args, cache) =>
              invalidateTaskGraphs(cache, args.taskId as string),
          },
        },
      }),
      fetchExchange,
    ],
  });
}

const vars = (taskId: string) => ({ taskId, depth: 2 });

async function load(client: Client, taskId: string) {
  await client.query(TaskGraphDocument, vars(taskId)).toPromise();
}

async function cached(client: Client, taskId: string) {
  const result = await client
    .query(TaskGraphDocument, vars(taskId), { requestPolicy: 'cache-only' })
    .toPromise();
  return result.data?.taskGraph ?? null;
}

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
    await load(client, 'a');

    await client.mutation(RenameDocument, {}).toPromise();

    expect((await cached(client, 'a'))?.nodes[0].title).toBe('Renamed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('drops only the graphs that show the changed task', async () => {
    const client = makeClient();
    await load(client, 'a');
    await load(client, 'b');

    await client.mutation(InvalidateDocument, { taskId: 'shared' }).toPromise();

    expect(await cached(client, 'a')).toBeNull();
    expect(await cached(client, 'b')).not.toBeNull();
  });
});

describe('taskLinksChanged', () => {
  it('reports a change only when the set of links differs', () => {
    expect(taskLinksChanged('links-1', [{ id: 'r1' }])).toBe(true);
    expect(taskLinksChanged('links-1', [{ id: 'r1' }])).toBe(false);
    expect(taskLinksChanged('links-1', [{ id: 'r1' }, { id: 'r2' }])).toBe(true);
    expect(taskLinksChanged('links-1', [{ id: 'r2' }, { id: 'r1' }])).toBe(false);
    expect(taskLinksChanged('links-1', [])).toBe(true);
  });
});
