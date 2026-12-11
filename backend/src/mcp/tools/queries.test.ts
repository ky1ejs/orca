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
};

function sampleValue(prop: JsonSchema): unknown {
  if (prop.enum) return prop.enum[0];
  if (prop.type === 'boolean') return true;
  if (prop.type === 'number') return 1;
  if (prop.type === 'array') return ['x'];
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
});
