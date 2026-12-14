import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../server.js';
import type { GraphqlResult } from './helpers.js';

type Call = { query: string; variables: Record<string, unknown> };

/** A client on an MCP server whose GraphQL executor records calls and returns `data`. */
async function connect(data: Record<string, unknown>) {
  const calls: Call[] = [];
  const server = createMcpServer({
    graphql: async (query, variables): Promise<GraphqlResult> => {
      calls.push({ query, variables });
      return { data };
    },
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return { isError: result.isError ?? false, text: result.content[0].text };
  };
  return { calls, call };
}

describe('add_comment', () => {
  it('adds the comment to the one subject named', async () => {
    const { calls, call } = await connect({ addComment: { id: 'c1', body: 'done' } });
    const result = await call('add_comment', {
      decisionId: 'ORCA-D3',
      body: 'done',
      authorLabel: 'loop',
    });
    expect(result.isError).toBe(false);
    expect(calls[0].variables).toEqual({
      input: { decisionId: 'ORCA-D3', body: 'done', authorLabel: 'loop' },
    });
  });

  it.each([{}, { taskId: 't1', projectId: 'p1' }])(
    'refuses anything but one subject: %j',
    async (subject) => {
      const { calls, call } = await connect({});
      const result = await call('add_comment', { ...subject, body: 'x' });
      expect(result).toEqual({
        isError: true,
        text: 'Give exactly one of taskId, projectId and decisionId.',
      });
      expect(calls).toEqual([]);
    },
  );
});

describe('list_comments', () => {
  it("returns the subject's comments, passing since and limit", async () => {
    const comments = [{ id: 'c2', body: 'newer' }];
    const { calls, call } = await connect({ project: { comments } });
    const result = await call('list_comments', {
      projectId: 'p1',
      since: '2026-12-14T00:00:00Z',
      limit: 5,
    });
    expect(JSON.parse(result.text)).toEqual(comments);
    expect(calls[0].query).toMatch(
      /project\(id: \$id\) \{ comments\(first: \$first, since: \$since\)/,
    );
    expect(calls[0].variables).toEqual({ id: 'p1', first: 5, since: '2026-12-14T00:00:00Z' });
  });
});

describe('update_task metadata', () => {
  it('sends the metadata object as entries, numbers as text and null removing a key', async () => {
    const { calls, call } = await connect({ updateTask: { id: 't1' } });
    await call('update_task', {
      id: 't1',
      metadata: { owner: 'loop-7', cycle: 3, round: null },
      ifUpdatedAt: '2026-12-14T06:00:00.000Z',
    });
    expect(calls[0].variables.input).toMatchObject({
      ifUpdatedAt: '2026-12-14T06:00:00.000Z',
      metadata: [
        { key: 'owner', value: 'loop-7' },
        { key: 'cycle', value: '3' },
        { key: 'round', value: null },
      ],
    });
  });
});

describe('list_tasks metadata filter', () => {
  const task = (displayId: string, metadata: Array<{ key: string; value: string }>) => ({
    displayId,
    title: displayId,
    status: 'TODO',
    projectId: null,
    labels: [],
    metadata,
  });
  const tasks = [
    task('A-1', [{ key: 'owner', value: 'loop-7' }]),
    task('A-2', [{ key: 'owner', value: 'loop-8' }]),
    task('A-3', []),
  ];

  it('keeps tasks with the key, and the value when given', async () => {
    const { call } = await connect({ workspace: { tasks } });
    const ids = async (args: Record<string, unknown>) =>
      JSON.parse((await call('list_tasks', { workspaceSlug: 'a', ...args })).text).map(
        (t: { displayId: string }) => t.displayId,
      );
    expect(await ids({ metadataKey: 'owner' })).toEqual(['A-1', 'A-2']);
    expect(await ids({ metadataKey: 'owner', metadataValue: 'loop-8' })).toEqual(['A-2']);
  });

  it('refuses a value without a key', async () => {
    const { call } = await connect({ workspace: { tasks } });
    const result = await call('list_tasks', { workspaceSlug: 'a', metadataValue: 'x' });
    expect(result).toEqual({ isError: true, text: 'metadataValue needs metadataKey.' });
  });
});
