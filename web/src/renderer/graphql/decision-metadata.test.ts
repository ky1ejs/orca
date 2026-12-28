import { readFileSync } from 'node:fs';
import { buildASTSchema, execute, parse, validate, visit } from 'graphql';
import { Client, fetchExchange } from 'urql';
import { cacheExchange } from '@urql/exchange-graphcache';
import { describe, expect, it, vi } from 'vitest';
import {
  AcknowledgeDecisionDocument,
  AnswerDecisionDocument,
  CancelDecisionDocument,
  DecisionChangedDocument,
  DecisionDocument,
  DecisionKind,
  DecisionStatus,
  MyDecisionsDocument,
  ProjectGoalDocument,
  ReopenDecisionDocument,
  TaskDocument,
  WorkspaceDecisionsDocument,
} from './__generated__/generated.js';
import { testDecision } from '../components/decisions/test-decisions.js';
import { decisionKeys, decisionRequiresOpening } from './decision-cache.js';
import { decisionMetadataExchange } from './decision-metadata.js';

const schema = parse(
  readFileSync(new URL('../../../../backend/src/schema/schema.graphql', import.meta.url), 'utf8'),
);
const current = buildASTSchema(schema);
const previous = buildASTSchema(
  visit(schema, {
    ObjectTypeDefinition(node) {
      if (node.name.value !== 'Decision') return;
      return {
        ...node,
        fields: node.fields?.filter(({ name }) => name.value !== 'title' && name.value !== 'kind'),
      };
    },
  }),
);
const beforeImpact = buildASTSchema(
  visit(schema, {
    ObjectTypeDefinition(node) {
      if (node.name.value !== 'Decision') return;
      return {
        ...node,
        fields: node.fields?.filter(({ name }) => name.value !== 'activeBlockedTaskCount'),
      };
    },
    InputObjectTypeDefinition(node) {
      if (node.name.value !== 'AnswerDecisionInput') return;
      return { ...node, fields: node.fields?.filter(({ name }) => name.value !== 'quickAnswer') };
    },
  }),
);
const decision = {
  ...testDecision({
    question: 'Can we ship?',
    title: 'Release approval',
    kind: DecisionKind.Approve,
  }),
  activeBlockedTaskCount: 4,
};

const task = {
  id: 't1',
  displayId: 'ORCA-1',
  title: 'Build the release',
  isExternal: false,
  isBlocked: true,
  status: 'TODO',
  priority: 'NONE',
  attachments: [],
  labels: [],
  pullRequests: [],
  metadata: [],
  relationships: [],
  subTasks: [],
  blockingDecisions: [decision],
  createdAt: decision.createdAt,
  updatedAt: decision.updatedAt,
};

function json(result: unknown) {
  return new Response(JSON.stringify(result), {
    headers: { 'content-type': 'application/graphql-response+json' },
  });
}

function makeClient(request: typeof fetch) {
  return new Client({
    url: 'http://test/graphql',
    preferGetMethod: false,
    fetch: request,
    exchanges: [cacheExchange({ keys: decisionKeys }), decisionMetadataExchange, fetchExchange],
  });
}

function mockServer(serverSchema: typeof current) {
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    const document = parse(query);
    const errors = validate(serverSchema, document);
    if (errors.length) return json({ errors });
    return json(
      await execute({
        schema: serverSchema,
        document,
        variableValues: variables,
        rootValue: {
          myDecisions: [decision],
          decisions: [decision],
          decision,
          task,
          project: { id: 'p1', blockingDecisions: [decision], tasks: [task] },
        },
      }),
    );
  });
  return { request, client: makeClient(request) };
}

describe('decision metadata during a backend rollout', () => {
  it('preserves title and kind with one request on the current schema', async () => {
    const { client, request } = mockServer(current);
    const { data, error } = await client.query(MyDecisionsDocument, {
      status: DecisionStatus.Open,
    });
    expect(error).toBeUndefined();
    expect(data?.myDecisions[0]).toMatchObject({ title: 'Release approval', kind: 'APPROVE' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries decision and task queries against the previous schema', async () => {
    const { client, request } = mockServer(previous);
    const results = await Promise.all([
      client.query(MyDecisionsDocument, {}),
      client.query(WorkspaceDecisionsDocument, { workspaceId: 'w1' }),
      client.query(DecisionDocument, { id: 'd1' }),
      client.query(TaskDocument, { id: 't1' }),
    ]);
    expect(results.map(({ error }) => error)).toEqual(Array(4).fill(undefined));
    const [mine, workspace, detail, task] = results;
    const legacy = { title: 'Can we ship?', kind: null };
    expect(mine.data?.myDecisions[0]).toMatchObject(legacy);
    expect(workspace.data?.decisions[0]).toMatchObject(legacy);
    expect(detail.data?.decision).toMatchObject(legacy);
    expect(task.data?.task).toMatchObject({
      title: 'Build the release',
      blockingDecisions: [legacy],
    });
    expect(request).toHaveBeenCalledTimes(8);
  });

  it('keeps task and goal views readable on a backend without decision impact', async () => {
    const { client, request } = mockServer(beforeImpact);
    const [taskResult, goalResult] = await Promise.all([
      client.query(TaskDocument, { id: 't1' }),
      client.query(ProjectGoalDocument, { id: 'p1' }),
    ]);

    expect(taskResult.error).toBeUndefined();
    expect(goalResult.error).toBeUndefined();
    expect(taskResult.data?.task?.title).toBe('Build the release');
    expect(goalResult.data?.project?.id).toBe('p1');
    expect(goalResult.data?.project?.tasks[0].id).toBe('t1');
    const impacts = [
      taskResult.data?.task?.blockingDecisions[0].activeBlockedTaskCount,
      goalResult.data?.project?.blockingDecisions[0].activeBlockedTaskCount,
      goalResult.data?.project?.tasks[0].blockingDecisions[0].activeBlockedTaskCount,
    ];
    expect(impacts).toEqual([null, null, null]);
    expect(impacts.every(decisionRequiresOpening)).toBe(true);
    expect(request).toHaveBeenCalledTimes(4);
    const goalQueries = request.mock.calls
      .map(([, init]) => JSON.parse(String(init?.body)).query as string)
      .filter((query) => query.includes('query ProjectGoal'));
    expect(goalQueries).toHaveLength(2);
    for (const query of goalQueries) expect(query).not.toMatch(/\bblocked(?:Projects|Tasks)\b/);
  });

  it('leaves decision mutations and subscriptions valid under both schemas', () => {
    for (const document of [
      AnswerDecisionDocument,
      CancelDecisionDocument,
      ReopenDecisionDocument,
      AcknowledgeDecisionDocument,
      DecisionChangedDocument,
    ]) {
      expect(validate(previous, document)).toEqual([]);
      expect(validate(current, document)).toEqual([]);
    }
  });

  it('retries a temporary unavailable response while refreshing the decision list', async () => {
    const { client, request } = mockServer(current);
    request.mockResolvedValueOnce(new Response('Temporarily unavailable', { status: 503 }));
    const result = await client.query(MyDecisionsDocument, { status: DecisionStatus.Open });
    expect(result.error).toBeUndefined();
    expect(result.data?.myDecisions).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('surfaces unrelated errors without retrying', async () => {
    const request = vi.fn<typeof fetch>(async () =>
      json({ errors: [{ message: 'Permission denied', extensions: { code: 'FORBIDDEN' } }] }),
    );
    const { error } = await makeClient(request).query(MyDecisionsDocument, {});
    expect(error?.graphQLErrors[0]?.message).toBe('Permission denied');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
