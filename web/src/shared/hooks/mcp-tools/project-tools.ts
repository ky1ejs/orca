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
  FULL_UPDATE_PROJECT_SELECTION,
  PROJECT_GOAL_SELECTION,
  metadataInput,
  type UpdatedItem,
  presentUpdate,
  updateProjectSelection,
} from './task-replies.js';

const DONE_WHEN_INPUT = z
  .array(z.object({ text: z.string(), met: z.boolean() }))
  .optional()
  .describe('Replace the ordered Done when checks. An empty list clears them.');

const PROJECT_METADATA_INPUT = z
  .record(z.string(), z.union([z.string(), z.number()]).nullable())
  .optional()
  .describe(
    'Metadata merged key by key. A null value removes its key. Keys are up to 100 letters, digits and . _ : - characters. Values are strings or numbers (kept as text) up to 2,000 characters. A project holds up to 50 keys.',
  );

export function registerProjectTools(server: McpServer, deps: McpToolsDeps): void {
  server.registerTool(
    'create_project',
    {
      description: 'Create a new project in a workspace.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        name: z.string().describe('Project name'),
        description: z.string().optional().describe('Project description'),
        initiativeId: z.string().optional().describe('Initiative ID to associate with'),
        doneWhen: DONE_WHEN_INPUT,
        metadata: PROJECT_METADATA_INPUT,
      },
    },
    async ({ workspaceId, name, description, initiativeId, doneWhen, metadata }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation CreateProject($input: CreateProjectInput!) {
          createProject(input: $input) {
            id name description initiativeId updatedAt ${PROJECT_GOAL_SELECTION}
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, {
          input: {
            workspaceId,
            name,
            description,
            initiativeId,
            doneWhen,
            metadata: metadataInput(metadata),
          },
        });

        if (json.errors || !json.data?.createProject) {
          return toolError(`Failed to create project: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolJson(json.data.createProject);
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );

  server.registerTool(
    'update_project',
    {
      description:
        "Update a project by ID. All fields are optional; only the ones given change. Returns the project's id and new updatedAt, and only the parts the call changed, with a new or appended description as its descriptionLength and metadata as only the keys given (null for a removed key). Pass full to get the whole project back instead.",
      inputSchema: {
        id: z.string().describe('The project ID'),
        name: z.string().optional().describe('New project name'),
        description: z.string().optional().describe('New project description'),
        defaultDirectory: z
          .string()
          .nullable()
          .optional()
          .describe('New default directory path, or null to clear'),
        initiativeId: z
          .string()
          .nullable()
          .optional()
          .describe('Initiative ID to associate with, or null to disassociate'),
        done: z
          .boolean()
          .optional()
          .describe(
            "true marks the project done: the app's sidebar tucks it away and completedAt is set. false makes it active again. Its tasks don't change.",
          ),
        descriptionAppend: z
          .string()
          .optional()
          .describe(
            "Text to add to the end of the description, on a new line, without rewriting the rest. Can't be given with description.",
          ),
        ifUpdatedAt: z
          .string()
          .optional()
          .describe(
            "The project's updatedAt from when you read it, as returned by get_project. The update fails with a CONFLICT error, changing nothing, if the project has changed since; read it again and retry.",
          ),
        doneWhen: DONE_WHEN_INPUT,
        metadata: PROJECT_METADATA_INPUT,
        full: z
          .boolean()
          .optional()
          .describe(
            'Return the whole project (name, description, default directory, initiative, completedAt, Done when checks, metadata) rather than only what changed',
          ),
      },
    },
    async ({
      id,
      name,
      description,
      defaultDirectory,
      initiativeId,
      done,
      descriptionAppend,
      ifUpdatedAt,
      doneWhen,
      metadata,
      full,
    }) => {
      const input = {
        name,
        description,
        defaultDirectory,
        initiativeId,
        done,
        descriptionAppend,
        ifUpdatedAt,
        doneWhen,
        metadata: metadataInput(metadata),
      };
      const selection = full ? FULL_UPDATE_PROJECT_SELECTION : updateProjectSelection(input);
      const mutation = `
        mutation UpdateProject($id: ID!, $input: UpdateProjectInput!) {
          updateProject(id: $id, input: $input) { ${selection} }
        }
      `;

      return runGraphqlTool(
        deps,
        'update project',
        mutation,
        { id, input },
        'updateProject',
        (item) =>
          full ? item : presentUpdate(item as UpdatedItem, metadata && Object.keys(metadata)),
      );
    },
  );

  server.registerTool(
    'delete_project',
    {
      description:
        'Delete (archive) a project by ID. It drops out of project lists, and nothing restores it through the API. Its tasks are kept and stay in workspace task lists. To finish a project and keep it, use update_project with done instead.',
      inputSchema: {
        id: z.string().describe('The project ID to delete'),
      },
    },
    async ({ id }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation ArchiveProject($id: ID!) {
          archiveProject(id: $id) {
            id archivedAt
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, { id });

        if (json.errors || !json.data?.archiveProject) {
          return toolError(`Failed to delete project: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolJson(json.data.archiveProject);
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );
}
