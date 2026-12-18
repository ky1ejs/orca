// For tests: an MCP client on a server whose GraphQL executor is faked.

import { type FieldNode, type OperationDefinitionNode, parse } from 'graphql';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../server.js';
import type { GraphqlExecutor, GraphqlResult } from './helpers.js';

type Variables = Parameters<GraphqlExecutor>[1];

/** A client on an MCP server whose GraphQL executor records calls and returns `data`. */
export async function connect(data: NonNullable<GraphqlResult['data']>) {
  const calls: Array<{ query: string; variables: Variables }> = [];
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
  const call = async (name: string, args: Variables) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return { isError: result.isError ?? false, text: result.content[0].text };
  };
  return { calls, call };
}

/**
 * The fields a query selects on its one root field, or on the field `path`
 * names below it, with nested selections left out.
 */
export function selectedFields(query: string, path: string[] = []): string[] {
  const operation = parse(query).definitions[0] as OperationDefinitionNode;
  let field = operation.selectionSet.selections[0] as FieldNode;
  for (const name of path) {
    const child = field.selectionSet?.selections.find(
      (node) => (node as FieldNode).name.value === name,
    );
    if (!child) return [];
    field = child as FieldNode;
  }
  return (field.selectionSet?.selections ?? []).map((node) => (node as FieldNode).name.value);
}
