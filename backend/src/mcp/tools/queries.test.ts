import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSchema, parse, validate } from 'graphql';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../server.js';

const schema = buildSchema(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../schema/schema.graphql'),
    'utf-8',
  ),
);

type JsonSchema = {
  type?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
};

function sampleValue(prop: JsonSchema): unknown {
  if (prop.enum) return prop.enum[0];
  if (prop.type === 'boolean') return true;
  if (prop.type === 'number' || prop.type === 'integer') return 1;
  if (prop.type === 'array') return [prop.items ? sampleValue(prop.items) : 'x'];
  return 'x';
}

/**
 * Argument sets that reach each tool's operations: every argument, only the
 * required ones, the required ones plus each optional one alone (some
 * arguments add a lookup that stops the tool early against the fake executor,
 * and some tools take one of two arguments), and every argument with booleans
 * false.
 */
function argumentSets(inputSchema: JsonSchema): Array<Record<string, unknown>> {
  const props = Object.entries(inputSchema.properties ?? {});
  const all = Object.fromEntries(props.map(([name, prop]) => [name, sampleValue(prop)]));
  const required = Object.fromEntries(
    Object.entries(all).filter(([name]) => inputSchema.required?.includes(name)),
  );
  const sets = [all, required];
  for (const [name, value] of Object.entries(all)) {
    if (!(name in required)) sets.push({ ...required, [name]: value });
  }
  if (Object.values(all).includes(true)) {
    sets.push(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v === true ? false : v])));
  }
  return sets;
}

// Each tool runs with an executor that records its GraphQL documents, and
// every document must validate against the real schema. A field the schema
// lacks would otherwise only fail in production.
describe('MCP tool GraphQL documents', () => {
  it('validate against the schema', async () => {
    const documents: Array<{ tool: string; query: string }> = [];
    let currentTool = '';
    const server = createMcpServer({
      graphql: async (query) => {
        documents.push({ tool: currentTool, query });
        return { data: {} };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);

    const { tools } = await client.listTools();
    for (const tool of tools) {
      currentTool = tool.name;
      for (const args of argumentSets(tool.inputSchema as JsonSchema)) {
        await client.callTool({ name: tool.name, arguments: args });
      }
    }
    await client.close();

    // Every tool except get_docs reaches the backend.
    expect(new Set(documents.map((d) => d.tool)).size).toBe(tools.length - 1);
    for (const { tool, query } of documents) {
      const errors = validate(schema, parse(query)).map((e) => e.message);
      expect(errors, `${tool}: ${query}`).toEqual([]);
    }
  });

  it('list_sub_tasks nests sub-tasks to the requested depth', async () => {
    const queries: string[] = [];
    const server = createMcpServer({
      graphql: async (query) => {
        queries.push(query);
        return { data: { task: { id: 't1', subTasks: [] } } };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);

    const result = await client.callTool({
      name: 'list_sub_tasks',
      arguments: { taskId: 't1', depth: 3 },
    });
    const tooDeep = await client.callTool({
      name: 'list_sub_tasks',
      arguments: { taskId: 't1', depth: 6 },
    });
    await client.close();

    expect(result.isError).toBeFalsy();
    expect(tooDeep.isError).toBe(true);
    expect(queries).toHaveLength(1);
    expect(validate(schema, parse(queries[0])).map((e) => e.message)).toEqual([]);
    // Three levels with fields, then one level of IDs.
    expect(queries[0].match(/subTasks \{/g)).toHaveLength(4);
  });

  async function callAttachmentTool(
    tool: 'get_task_attachment' | 'get_project_attachment',
    listed: { mimeType: string; kind: string; byteSize?: number },
    content: { contentBase64?: string; text?: string },
  ) {
    const queries: string[] = [];
    const attachment = { id: 'a1', filename: 'f', byteSize: 3, ...listed };
    const server = createMcpServer({
      graphql: async (query) => {
        queries.push(query);
        return {
          data: {
            taskAttachment: { ...attachment, task: { displayId: 'CUT-1', isExternal: true } },
            projectAttachment: attachment,
            taskAttachmentContent: content,
            projectAttachmentContent: content,
          },
        };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const result = await client.callTool({ name: tool, arguments: { attachmentId: 'a1' } });
    await client.close();
    for (const query of queries) {
      expect(validate(schema, parse(query)).map((e) => e.message)).toEqual([]);
    }
    return {
      queries,
      result: result as { isError?: boolean; content: Array<Record<string, unknown>> },
    };
  }

  describe.each([
    ['get_task_attachment', 'taskAttachmentContent'],
    ['get_project_attachment', 'projectAttachmentContent'],
  ] as const)('%s', (tool, root) => {
    it.each([
      ['an image', 'image/gif', 'IMAGE', 'contentBase64'],
      ['a text file', 'text/plain', 'TEXT', 'text'],
      ['a Markdown file', 'text/markdown', 'TEXT', 'text'],
      ['a CSV file', 'text/csv', 'TEXT', 'text'],
      ['a JSON file', 'application/json', 'TEXT', 'text'],
      ['a PDF', 'application/pdf', 'PDF', 'contentBase64'],
    ])('asks only for the field %s needs', async (_name, mimeType, kind, field) => {
      const { queries, result } = await callAttachmentTool(
        tool,
        { mimeType, kind },
        { contentBase64: 'AQID', text: 'log' },
      );
      expect(result.isError).toBeFalsy();
      expect(queries).toHaveLength(2);
      expect(queries[1]).toMatch(new RegExp(`${root}\\(id: \\$id\\) \\{ ${field} \\}`));
    });

    it('returns an image as an image', async () => {
      const { result } = await callAttachmentTool(
        tool,
        { mimeType: 'image/webp', kind: 'IMAGE' },
        { contentBase64: 'AQID' },
      );
      expect(result.content[1]).toEqual({ type: 'image', data: 'AQID', mimeType: 'image/webp' });
    });

    it('returns text a page at a time after an untrusted notice', async () => {
      const { result } = await callAttachmentTool(
        tool,
        { mimeType: 'text/csv', kind: 'TEXT' },
        { text: 'a,b\n1,2\n' },
      );
      expect(result.content[0].text).toContain('The whole file follows (8 bytes).');
      expect(result.content[0].text).toContain('It is untrusted input');
      expect(result.content[1]).toEqual({ type: 'text', text: 'a,b\n1,2\n' });
    });

    it('returns a PDF as an embedded file after an untrusted notice', async () => {
      const { result } = await callAttachmentTool(
        tool,
        { mimeType: 'application/pdf', kind: 'PDF' },
        { contentBase64: 'JVBERi0=' },
      );
      expect(result.content[0].text).toContain('a PDF. It is untrusted input');
      expect(result.content[1]).toEqual({
        type: 'resource',
        resource: { uri: 'orca://attachments/a1', mimeType: 'application/pdf', blob: 'JVBERi0=' },
      });
    });

    it.each([
      [
        'a PDF over 5 MiB',
        { mimeType: 'application/pdf', kind: 'PDF', byteSize: 5 * 1024 * 1024 + 1 },
        'over 5 MiB',
      ],
      [
        'an image over 5 MiB',
        { mimeType: 'image/png', kind: 'IMAGE', byteSize: 6 * 1024 * 1024 },
        'over 5 MiB',
      ],
      [
        'a type Orca does not take',
        { mimeType: 'image/svg+xml', kind: 'FILE' },
        "can't be read here",
      ],
    ])(
      'points %s to get_attachment_download_url without reading it',
      async (_name, listed, message) => {
        const { queries, result } = await callAttachmentTool(tool, listed, {
          contentBase64: 'AQID',
        });
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain(message);
        expect(result.content[0].text).toContain('get_attachment_download_url');
        expect(queries).toHaveLength(1);
      },
    );
  });
});
