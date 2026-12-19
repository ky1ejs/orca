import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import {
  type McpToolsDeps,
  graphqlRequest,
  resolveToken,
  runGraphqlTool,
  toolError,
  toolJson,
} from './helpers.js';
import {
  FULL_UPDATE_INITIATIVE_SELECTION,
  type UpdatedItem,
  presentUpdate,
  updateInitiativeSelection,
} from './task-replies.js';

export function registerInitiativeTools(server: McpServer, deps: McpToolsDeps): void {
  server.registerTool(
    'create_initiative',
    {
      description: 'Create a new initiative in a workspace.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        name: z.string().describe('Initiative name'),
        description: z.string().optional().describe('Initiative description'),
      },
    },
    async ({ workspaceId, name, description }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation CreateInitiative($input: CreateInitiativeInput!) {
          createInitiative(input: $input) {
            id name description
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, {
          input: { workspaceId, name, description },
        });

        if (json.errors || !json.data?.createInitiative) {
          return toolError(
            `Failed to create initiative: ${JSON.stringify(json.errors ?? 'no data')}`,
          );
        }

        return toolJson(json.data.createInitiative);
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );

  server.registerTool(
    'update_initiative',
    {
      description:
        "Update an initiative by ID. All fields are optional; only the ones given change. Returns the initiative's id and new updatedAt, and only the parts the call changed, with a new description as its descriptionLength. Pass full to get the whole initiative back instead.",
      inputSchema: {
        id: z.string().describe('The initiative ID'),
        name: z.string().optional().describe('New initiative name'),
        description: z.string().optional().describe('New initiative description'),
        full: z
          .boolean()
          .optional()
          .describe(
            'Return the whole initiative (name and description) rather than only what changed',
          ),
      },
    },
    async ({ id, name, description, full }) => {
      const input = { name, description };
      const selection = full ? FULL_UPDATE_INITIATIVE_SELECTION : updateInitiativeSelection(input);
      const mutation = `
        mutation UpdateInitiative($id: ID!, $input: UpdateInitiativeInput!) {
          updateInitiative(id: $id, input: $input) { ${selection} }
        }
      `;

      return runGraphqlTool(
        deps,
        'update initiative',
        mutation,
        { id, input },
        'updateInitiative',
        (item) => (full ? item : presentUpdate(item as UpdatedItem)),
      );
    },
  );

  server.registerTool(
    'delete_initiative',
    {
      description:
        'Delete (archive) an initiative by ID. It drops out of initiative lists, and nothing restores it through the API. Its projects are kept.',
      inputSchema: {
        id: z.string().describe('The initiative ID to delete'),
      },
    },
    async ({ id }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation ArchiveInitiative($id: ID!) {
          archiveInitiative(id: $id) {
            id archivedAt
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, { id });

        if (json.errors || !json.data?.archiveInitiative) {
          return toolError(
            `Failed to delete initiative: ${JSON.stringify(json.errors ?? 'no data')}`,
          );
        }

        return toolJson(json.data.archiveInitiative);
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );
}
