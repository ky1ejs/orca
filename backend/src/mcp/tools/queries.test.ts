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

  it.each([
    ['an image', 'image/png', 'contentBase64'],
    ['a text file', 'text/plain', 'text'],
  ])('get_task_attachment asks only for the field %s needs', async (_name, mimeType, field) => {
    const queries: string[] = [];
    const server = createMcpServer({
      graphql: async (query) => {
        queries.push(query);
        return {
          data: {
            taskAttachment: {
              filename: 'attachment-1',
              mimeType,
              byteSize: 3,
              task: { displayId: 'CUT-1', isExternal: true },
            },
            taskAttachmentContent: { contentBase64: 'AQID', text: 'log' },
          },
        };
      },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const result = await client.callTool({
      name: 'get_task_attachment',
      arguments: { attachmentId: 'a1' },
    });
    await client.close();

    expect(result.isError).toBeFalsy();
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(validate(schema, parse(query)).map((e) => e.message)).toEqual([]);
    }
    expect(queries[1]).toMatch(new RegExp(`taskAttachmentContent\\(id: \\$id\\) \\{ ${field} \\}`));
  });
});
