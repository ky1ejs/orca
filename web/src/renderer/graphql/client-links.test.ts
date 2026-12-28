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

describe('decision impact', () => {
  const taskQuery = `query Task($id: ID!) {
    task(id: $id) { id blockingDecisions { id activeBlockedTaskCount } }
  }`;
  const projectQuery = `query ProjectGoal($id: ID!) {
    project(id: $id) { id tasks { id blockingDecisions { id activeBlockedTaskCount } } }
  }`;
  const projectChanged = `subscription ProjectChanged($workspaceId: ID!) {
    projectChanged(workspaceId: $workspaceId) { id initiativeId archivedAt }
  }`;
  const taskDeleted = `subscription TaskDeleted($workspaceId: ID!) {
    taskDeleted(workspaceId: $workspaceId)
  }`;

  it('refreshes both views after an unseen task reopens, a project is archived, or a task is deleted', async () => {
    let count = 4;
    fetchMock.mockImplementation(async (_url, init: RequestInit) => {
      const { operationName } = JSON.parse(String(init.body));
      const task = {
        __typename: 'Task',
        id: 'a',
        blockingDecisions: [
          { __typename: 'Decision', id: 'decision', activeBlockedTaskCount: count },
        ],
      };
      const project = { __typename: 'Project', id: 'p', tasks: [task] };
      return new Response(
        JSON.stringify({ data: operationName === 'Task' ? { task } : { project } }),
        {
          headers: { 'content-type': 'application/json' },
        },
      );
    });
    const seen: Record<string, number> = {};
    client.query(taskQuery, { id: 'a' }).subscribe(({ data }) => {
      if (data?.task) seen.task = data.task.blockingDecisions[0].activeBlockedTaskCount;
    });
    client.query(projectQuery, { id: 'p' }).subscribe(({ data }) => {
      if (data?.project)
        seen.project = data.project.tasks[0].blockingDecisions[0].activeBlockedTaskCount;
    });
    await vi.waitFor(() => expect(seen).toEqual({ task: 4, project: 4 }));
    for (const subscription of [TASK_CHANGED, projectChanged, taskDeleted]) {
      client.subscription(subscription, { workspaceId: 'w' }).subscribe(() => {});
    }
    await vi.waitFor(() => expect(sinks).toHaveLength(3));

    count = 5;
    sinks[0].next({
      data: {
        taskChanged: { ...task('fifth', false, 'BLOCKS', other('b', false)), projectId: 'p' },
      },
    });
    await vi.waitFor(() => expect(seen).toEqual({ task: 5, project: 5 }));

    count = 4;
    sinks[1].next({
      data: {
        projectChanged: {
          __typename: 'Project',
          id: 'other',
          initiativeId: null,
          archivedAt: '2026-01-01',
        },
      },
    });
    await vi.waitFor(() => expect(seen).toEqual({ task: 4, project: 4 }));

    count = 3;
    sinks[2].next({ data: { taskDeleted: 'fifth' } });
    await vi.waitFor(() => expect(seen).toEqual({ task: 3, project: 3 }));
  });
});
