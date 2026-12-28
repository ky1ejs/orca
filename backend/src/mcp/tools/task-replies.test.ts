import { describe, expect, it } from 'vitest';
import { connect, selectedFields as topFields } from './test-client.js';
import { TASK_FIELD_NAMES, taskSelection } from './task-replies.js';

const DESCRIPTION = 'Why: a long story.\n\nloop-state: {"stage": "review"}';

const TASK = {
  id: 't1',
  displayId: 'ORCA-1',
  isExternal: false,
  updatedAt: '2026-12-18T10:00:00.000Z',
  title: 'A task',
  description: DESCRIPTION,
  status: 'IN_PROGRESS',
  metadata: [
    { key: 'owner', value: 'loop-7' },
    { key: 'round', value: '2' },
  ],
};

describe('get_task', () => {
  it('reads the whole task by default, as compact JSON', async () => {
    const { calls, call } = await connect({ task: TASK });
    const { text } = await call('get_task', { id: 't1' });
    expect(text).not.toContain('\n  ');
    expect(JSON.parse(text).description).toBe(DESCRIPTION);
    expect(topFields(calls[0].query)).toEqual(topFields(`{ task { ${taskSelection()} } }`));
    expect(topFields(calls[0].query)).toContain('blockingDecisions');
  });

  it('selects and returns the short title and kind of a blocking decision', async () => {
    const decision = { id: 'd1', title: 'Release approval', kind: 'APPROVE' };
    const { calls, call } = await connect({ task: { ...TASK, blockingDecisions: [decision] } });
    const { text } = await call('get_task', { id: 't1', fields: ['blockingDecisions'] });
    expect(topFields(calls[0].query, ['blockingDecisions'])).toEqual(
      expect.arrayContaining(['title', 'kind']),
    );
    expect(JSON.parse(text).blockingDecisions).toEqual([decision]);
  });

  it('asks GraphQL only for the fields named, beside the task identity', async () => {
    const { calls, call } = await connect({ task: TASK });
    await call('get_task', { id: 't1', fields: ['status', 'metadata'] });
    expect(topFields(calls[0].query)).toEqual([
      'id',
      'displayId',
      'isExternal',
      'updatedAt',
      'status',
      'metadata',
    ]);
  });

  it('leaves the description out with summary', async () => {
    const { calls, call } = await connect({ task: TASK });
    await call('get_task', { id: 't1', summary: true });
    const fields = topFields(calls[0].query);
    expect(fields).not.toContain('description');
    expect(fields).toContain('pullRequests');
  });

  it('returns only the end of the description with descriptionTail, even with fields', async () => {
    const { calls, call } = await connect({ task: TASK });
    const { text } = await call('get_task', {
      id: 't1',
      fields: ['status'],
      descriptionTail: 30,
    });
    expect(topFields(calls[0].query)).toContain('description');
    const task = JSON.parse(text);
    expect(task.description).toBeUndefined();
    expect(task.descriptionTail).toBe(DESCRIPTION.slice(-30));
    expect(task.descriptionLength).toBe(DESCRIPTION.length);
  });

  it('refuses fields with summary', async () => {
    const { calls, call } = await connect({ task: TASK });
    const result = await call('get_task', { id: 't1', fields: ['status'], summary: true });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('keeps the untrusted notice on an external task whatever the fields', async () => {
    const { call } = await connect({ task: { ...TASK, isExternal: true } });
    const task = JSON.parse((await call('get_task', { id: 't1', fields: ['status'] })).text);
    expect(task.untrustedNotice).toBeDefined();
  });

  it('offers every field the selection knows', () => {
    expect(TASK_FIELD_NAMES).toContain('description');
    expect(TASK_FIELD_NAMES).not.toContain('id');
  });
});

describe('update_task', () => {
  it('asks for and returns only the identity, updatedAt and the parts it changed', async () => {
    const { calls, call } = await connect({
      updateTask: {
        id: 't1',
        displayId: 'ORCA-1',
        isExternal: false,
        updatedAt: TASK.updatedAt,
        status: 'DONE',
      },
    });
    const reply = JSON.parse((await call('update_task', { id: 't1', status: 'DONE' })).text);
    expect(topFields(calls[0].query)).toEqual([
      'id',
      'displayId',
      'isExternal',
      'updatedAt',
      'status',
    ]);
    expect(reply).toEqual({
      id: 't1',
      displayId: 'ORCA-1',
      isExternal: false,
      updatedAt: TASK.updatedAt,
      status: 'DONE',
    });
  });

  it('keeps the untrusted-input notice on an external task', async () => {
    const { call } = await connect({
      updateTask: { id: 't1', displayId: 'ORCA-1', isExternal: true, status: 'DONE' },
    });
    const reply = JSON.parse((await call('update_task', { id: 't1', status: 'DONE' })).text);
    expect(reply.untrustedNotice).toBeDefined();
  });

  it('returns a changed description as its length', async () => {
    const { calls, call } = await connect({
      updateTask: {
        id: 't1',
        displayId: 'ORCA-1',
        updatedAt: TASK.updatedAt,
        description: DESCRIPTION,
      },
    });
    const reply = JSON.parse(
      (await call('update_task', { id: 't1', descriptionAppend: 'more', ifUpdatedAt: 'x' })).text,
    );
    expect(topFields(calls[0].query)).toEqual([
      'id',
      'displayId',
      'isExternal',
      'updatedAt',
      'description',
    ]);
    expect(reply.description).toBeUndefined();
    expect(reply.descriptionLength).toBe(DESCRIPTION.length);
  });

  it('returns only the metadata keys it named, with null for a removed key', async () => {
    const { call } = await connect({
      updateTask: {
        id: 't1',
        displayId: 'ORCA-1',
        updatedAt: TASK.updatedAt,
        metadata: TASK.metadata,
      },
    });
    const reply = JSON.parse(
      (await call('update_task', { id: 't1', metadata: { owner: 'loop-7', stale: null } })).text,
    );
    expect(reply.metadata).toEqual([
      { key: 'owner', value: 'loop-7' },
      { key: 'stale', value: null },
    ]);
  });

  it('counts a null input as a change', async () => {
    const { calls, call } = await connect({
      updateTask: { id: 't1', displayId: 'ORCA-1', updatedAt: TASK.updatedAt, assignee: null },
    });
    await call('update_task', { id: 't1', assigneeId: null });
    expect(topFields(calls[0].query)).toEqual([
      'id',
      'displayId',
      'isExternal',
      'updatedAt',
      'assignee',
    ]);
  });

  it('returns the whole task with full', async () => {
    const { calls, call } = await connect({ updateTask: { ...TASK, isExternal: true } });
    const reply = JSON.parse(
      (await call('update_task', { id: 't1', status: 'DONE', full: true })).text,
    );
    expect(topFields(calls[0].query)).toContain('description');
    expect(reply.description).toBe(DESCRIPTION);
    expect(reply.untrustedNotice).toBeDefined();
  });
});

describe('create_task', () => {
  it('returns the new task with its description as its length', async () => {
    const { calls, call } = await connect({ createTask: { ...TASK, isExternal: true } });
    const reply = JSON.parse(
      (await call('create_task', { workspaceId: 'w1', title: 'A task', description: DESCRIPTION }))
        .text,
    );
    expect(topFields(calls[0].query)).toContain('updatedAt');
    expect(reply.description).toBeUndefined();
    expect(reply.descriptionLength).toBe(DESCRIPTION.length);
    expect(reply.untrustedNotice).toBeDefined();
  });
});

describe('update_project and update_initiative', () => {
  it('return the identity, updatedAt and what changed', async () => {
    const { calls, call } = await connect({
      updateProject: { id: 'p1', updatedAt: TASK.updatedAt, name: 'New', description: 'abc' },
      updateInitiative: { id: 'i1', updatedAt: TASK.updatedAt, description: 'abcd' },
    });
    const project = JSON.parse(
      (await call('update_project', { id: 'p1', name: 'New', description: 'abc' })).text,
    );
    expect(topFields(calls[0].query)).toEqual(['id', 'updatedAt', 'name', 'description']);
    expect(project).toEqual({
      id: 'p1',
      updatedAt: TASK.updatedAt,
      name: 'New',
      descriptionLength: 3,
    });

    const initiative = JSON.parse(
      (await call('update_initiative', { id: 'i1', description: 'abcd' })).text,
    );
    expect(initiative).toEqual({ id: 'i1', updatedAt: TASK.updatedAt, descriptionLength: 4 });
  });

  it('return the whole item with full', async () => {
    const { calls, call } = await connect({
      updateProject: { id: 'p1', updatedAt: TASK.updatedAt, name: 'New', description: 'abc' },
    });
    const project = JSON.parse(
      (await call('update_project', { id: 'p1', name: 'New', full: true })).text,
    );
    expect(topFields(calls[0].query)).toContain('defaultDirectory');
    expect(project.description).toBe('abc');
  });
});

describe('get_project', () => {
  it("leaves its tasks' descriptions out with summary", async () => {
    const { description: _, ...withoutDescription } = TASK;
    const { calls, call } = await connect({
      project: {
        id: 'p1',
        name: 'Project',
        description: 'The project',
        tasks: [{ ...withoutDescription, labels: [], pullRequestsChangedAt: null }],
      },
    });
    const project = JSON.parse((await call('get_project', { id: 'p1', summary: true })).text);
    expect(topFields(calls[0].query)).toContain('description');
    expect(topFields(calls[0].query, ['tasks'])).not.toContain('description');
    expect(project.description).toBe('The project');
    expect(project.tasks[0].changedAt).toBe(TASK.updatedAt);
  });
});
