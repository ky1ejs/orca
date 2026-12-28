import { describe, expect, it } from 'vitest';
import { connect, selectedFields } from './test-client.js';

describe('decision write tools', () => {
  it('accepts title and kind on create and update and returns both fields', async () => {
    const { calls, call } = await connect({ createDecision: {}, updateDecision: {} });
    await call('create_decision', {
      workspaceId: 'ws1',
      question: 'Ship it?',
      title: 'Release approval',
      kind: 'APPROVE',
      deciderId: 'u1',
    });
    expect(calls[0].variables).toMatchObject({
      input: { question: 'Ship it?', title: 'Release approval', kind: 'APPROVE' },
    });
    expect(selectedFields(calls[0].query)).toEqual(expect.arrayContaining(['title', 'kind']));
    await call('update_decision', { id: 'd1', title: null, kind: 'CHECK' });
    expect(calls[1].variables).toMatchObject({ input: { title: null, kind: 'CHECK' } });
    expect(selectedFields(calls[1].query)).toEqual(expect.arrayContaining(['title', 'kind']));
  });

  it('accepts 80 Unicode code points and rejects 81 for decision titles', async () => {
    const { calls, call } = await connect({ createDecision: {}, updateDecision: {} });
    const create = (title: string) =>
      call('create_decision', { workspaceId: 'ws1', question: 'Ship it?', deciderId: 'u1', title });
    const update = (title: string) => call('update_decision', { id: 'd1', title });
    const title = '🚢'.repeat(80);

    for (const write of [create, update]) {
      expect((await write(title)).isError).toBe(false);
      expect(await write(title + '🚢')).toMatchObject({
        isError: true,
        text: expect.stringContaining('The title is longer than 80 characters'),
      });
    }
    expect(calls).toHaveLength(2);
    for (const { variables } of calls) expect(variables).toMatchObject({ input: { title } });
  });
});

function task(
  id: string,
  updatedAt: string,
  description: string | null,
  pullRequestsChangedAt: string | null = null,
) {
  return {
    id,
    displayId: id.toUpperCase(),
    title: `Task ${id}`,
    description,
    status: 'TODO',
    priority: 'NONE',
    projectId: 'p1',
    parentId: null,
    isExternal: false,
    assignee: null,
    labels: [],
    metadata: [],
    pullRequests: [{ number: 7 }],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt,
    pullRequestsChangedAt,
  };
}

const TASKS = [
  task('t1', '2026-12-10T00:00:00.000Z', 'old description', '2026-12-14T09:30:00.000Z'),
  task('t2', '2026-12-14T09:00:00.000Z', 'a long description that ends with the latest note'),
  task('t3', '2026-12-14T10:00:00.000Z', null),
];

const WITHOUT_DESCRIPTIONS = TASKS.map(({ description: _, ...rest }) => rest);

describe('list_tasks', () => {
  it('returns descriptions and linked PR numbers by default', async () => {
    const { call } = await connect({ project: { tasks: TASKS } });
    const tasks = JSON.parse((await call('list_tasks', { projectId: 'p1' })).text);
    expect(tasks[0].description).toBe('old description');
    expect(tasks[0].pullRequests).toEqual([{ number: 7 }]);
  });

  it('does not ask for descriptions with summary', async () => {
    const { calls, call } = await connect({ project: { tasks: WITHOUT_DESCRIPTIONS } });
    const tasks = JSON.parse((await call('list_tasks', { projectId: 'p1', summary: true })).text);
    expect(selectedFields(calls[0].query, ['tasks'])).toContain('isBlocked');
    expect(selectedFields(calls[0].query, ['tasks'])).not.toContain('description');
    expect(tasks.map((t: Record<string, unknown>) => 'description' in t)).toEqual([
      false,
      false,
      false,
    ]);
    expect(tasks[1].updatedAt).toBe('2026-12-14T09:00:00.000Z');
  });

  it('returns only the end of each description with descriptionTail', async () => {
    const { call } = await connect({ project: { tasks: TASKS } });
    const tasks = JSON.parse(
      (await call('list_tasks', { projectId: 'p1', descriptionTail: 11 })).text,
    );
    expect(tasks[1]).toMatchObject({ descriptionTail: 'latest note', descriptionLength: 49 });
    expect(tasks[1]).not.toHaveProperty('description');
    expect(tasks[2]).toMatchObject({ descriptionTail: null, descriptionLength: 0 });
  });

  it('keeps only tasks changed after updatedSince', async () => {
    const { call } = await connect({ project: { tasks: TASKS } });
    const tasks = JSON.parse(
      (await call('list_tasks', { projectId: 'p1', updatedSince: '2026-12-14T09:00:00Z' })).text,
    );
    expect(tasks.map((t: { id: string }) => t.id)).toEqual(['t1', 't3']);
  });

  it('returns changedAt, counting a pull request linked after the last update', async () => {
    const { call } = await connect({ project: { tasks: TASKS } });
    const tasks = JSON.parse((await call('list_tasks', { projectId: 'p1', summary: true })).text);
    expect(tasks.map((t: { changedAt: string }) => t.changedAt)).toEqual([
      '2026-12-14T09:30:00.000Z',
      '2026-12-14T09:00:00.000Z',
      '2026-12-14T10:00:00.000Z',
    ]);
    expect(tasks[0]).not.toHaveProperty('pullRequestsChangedAt');
  });

  it('refuses an updatedSince that is not a time', async () => {
    const { calls, call } = await connect({ project: { tasks: TASKS } });
    const result = await call('list_tasks', { projectId: 'p1', updatedSince: 'yesterday' });
    expect(result).toEqual({ isError: true, text: 'updatedSince is not a time: yesterday' });
    expect(calls).toEqual([]);
  });
});

describe('search_tasks', () => {
  it('takes summary and updatedSince like list_tasks', async () => {
    const { calls, call } = await connect({ workspace: { tasks: WITHOUT_DESCRIPTIONS } });
    const result = await call('search_tasks', {
      workspaceSlug: 'orca',
      query: 'task',
      summary: true,
      updatedSince: '2026-12-13T00:00:00Z',
    });
    const tasks = JSON.parse(result.text);
    expect(tasks.map((t: { id: string }) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(tasks[0]).not.toHaveProperty('description');
    expect(selectedFields(calls[0].query, ['tasks'])).not.toContain('description');
  });
});

describe('list_decisions', () => {
  it('passes kind filtering and selects title and kind for both decision lists', async () => {
    const { calls, call } = await connect({ decisions: [] });
    await call('list_decisions', { workspaceId: 'ws1', kind: 'APPROVE' });
    expect(calls[0].variables).toMatchObject({ filter: { kind: 'APPROVE' } });
    expect(selectedFields(calls[0].query)).toEqual(expect.arrayContaining(['title', 'kind']));
    await call('list_decisions', { kind: 'CHOOSE' });
    expect(selectedFields(calls[1].query)).toEqual(expect.arrayContaining(['title', 'kind']));
  });

  it('passes the filters and cursor, and defaults to answered decisions with answeredSince', async () => {
    const { calls, call } = await connect({ myDecisions: [] });
    await call('list_decisions', {
      askerName: 'Pillar',
      answeredSince: '2026-12-14T00:00:00Z',
      after: 'd9',
    });
    expect(calls[0].variables).toMatchObject({
      status: 'ANSWERED',
      after: 'd9',
      filter: { askerName: 'Pillar', answeredSince: '2026-12-14T00:00:00Z' },
    });
  });

  it('passes workspace filters to decisions', async () => {
    const { calls, call } = await connect({ decisions: [] });
    await call('list_decisions', { workspaceId: 'w1', deciderId: 'u1', blockedTaskId: 't1' });
    expect(calls[0].query).toMatch(/decisions\(workspaceId: \$workspaceId/);
    expect(calls[0].variables).toMatchObject({
      workspaceId: 'w1',
      filter: { deciderId: 'u1', blockedTaskId: 't1' },
    });
  });

  it('defaults to answered decisions with acknowledged', async () => {
    const { calls, call } = await connect({ myDecisions: [] });
    await call('list_decisions', { askerName: 'Pillar', acknowledged: false });
    expect(calls[0].variables).toMatchObject({
      status: 'ANSWERED',
      filter: { askerName: 'Pillar', acknowledged: false },
    });
  });
});

describe('answer_decision and acknowledge_decision', () => {
  it('passes noneOfTheOptions with the answer', async () => {
    const { calls, call } = await connect({ answerDecision: { id: 'd1' } });
    await call('answer_decision', { id: 'd1', answer: 'Neither', noneOfTheOptions: true });
    expect(calls[0].variables).toEqual({
      id: 'd1',
      input: { answer: 'Neither', noneOfTheOptions: true },
    });
  });

  it('acknowledges a decision and returns its status', async () => {
    const acknowledged = { id: 'd1', status: 'ANSWERED', acknowledgedAt: '2026-12-14T10:00:00Z' };
    const { calls, call } = await connect({ acknowledgeDecision: acknowledged });
    const result = await call('acknowledge_decision', { id: 'ORCA-D1' });
    expect(calls[0].query).toMatch(/acknowledgeDecision\(id: \$id\)/);
    expect(JSON.parse(result.text)).toEqual(acknowledged);
  });
});

describe('get_decisions', () => {
  it('returns each decision, with an error in place of one that was not found', async () => {
    const found = {
      id: 'd1',
      displayId: 'ORCA-D1',
      status: 'ANSWERED',
      chosenOption: 'a',
      title: 'Release approval',
      kind: 'APPROVE',
    };
    const { calls, call } = await connect({ decisionsByIds: [found, null] });
    const result = await call('get_decisions', { ids: ['ORCA-D1', 'ORCA-D404'] });
    expect(selectedFields(calls[0].query)).toEqual(expect.arrayContaining(['title', 'kind']));
    expect(calls[0].variables).toEqual({ ids: ['ORCA-D1', 'ORCA-D404'] });
    expect(JSON.parse(result.text)).toEqual([
      found,
      { id: 'ORCA-D404', error: 'Decision not found' },
    ]);
  });
});
