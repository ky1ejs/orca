// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from 'urql';

type Sink = { next: (result: { data: unknown }) => void };
const { sinks } = vi.hoisted(() => ({ sinks: [] as Sink[] }));

vi.mock('graphql-ws', async (importOriginal) => ({
  ...(await importOriginal<typeof import('graphql-ws')>()),
  createClient: () => ({
    subscribe: (_operation: unknown, sink: Sink) => {
      sinks.push(sink);
      return () => {};
    },
    dispose: () => {},
  }),
}));

vi.mock('../platform/usePlatform.js', () => ({ getPlatform: () => ({ kind: 'browser' }) }));

const TASK = `query Task($id: ID!) {
  task(id: $id) { id title isBlocked relationships { id displayType relatedTask { id title isBlocked } } }
}`;
const TASK_CHANGED = `subscription TaskChanged($workspaceId: ID!) {
  taskChanged(workspaceId: $workspaceId) {
    id title isBlocked projectId relationships { id displayType relatedTask { id title isBlocked } }
  }
}`;

/** A task as the server sends it, with one link seen from its own side. */
function task(id: string, isBlocked: boolean, displayType: string, other: object) {
  return {
    __typename: 'Task',
    id,
    title: `Task ${id}`,
    isBlocked,
    relationships: [
      { __typename: 'TaskRelationship', id: 'link', displayType, relatedTask: other },
    ],
  };
}
const other = (id: string, isBlocked: boolean) => ({
  __typename: 'Task',
  id,
  title: `Task ${id}`,
  isBlocked,
});

let client: Client;
const fetchMock = vi.fn();

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  const { createGraphQLClient } = await import('./client.js');
  ({ client } = await createGraphQLClient());
});

afterEach(() => {
  vi.unstubAllGlobals();
  sinks.length = 0;
});

describe('a link between two tasks', () => {
  it("still names the other task, with its Blocked tag, after that task's own change arrives", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ data: { task: task('a', false, 'BLOCKS', other('b', true)) } }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    const seen: unknown[] = [];
    client.query(TASK, { id: 'a' }).subscribe((result) => {
      const link = result.data?.task.relationships[0];
      seen.push([link.displayType, link.relatedTask.id, link.relatedTask.isBlocked]);
    });
    await vi.waitFor(() => expect(seen).toEqual([['BLOCKS', 'b', true]]));

    client.subscription(TASK_CHANGED, { workspaceId: 'w' }).subscribe(() => {});
    await vi.waitFor(() => expect(sinks).toHaveLength(1));
    // b's own event lists the same link from b's side, with a as the other task.
    sinks[0].next({
      data: {
        taskChanged: { ...task('b', false, 'BLOCKED_BY', other('a', false)), projectId: null },
      },
    });

    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['BLOCKS', 'b', false]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
