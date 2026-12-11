import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { type McpToolsDeps, runGraphqlTool, toolError } from './helpers.js';

const LABEL_FIELDS = 'id name color workspaceId createdAt';
const DEFAULT_LABEL_COLOR = '#6366F1';
// Matches the limit in src/schema/label.ts.
const MAX_LABEL_NAME_LENGTH = 50;
const COLOR_DESCRIPTION = 'Hex color, e.g. #FF5733';
const NAME_DESCRIPTION = `Label name, up to ${MAX_LABEL_NAME_LENGTH} characters`;

export function registerLabelTools(server: McpServer, deps: McpToolsDeps): void {
  // ── list_labels ───────────────────────────────────────────────────────
  server.registerTool(
    'list_labels',
    {
      description: 'List all labels in a workspace.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
      },
    },
    async ({ workspaceId }) =>
      runGraphqlTool(
        deps,
        'list labels',
        `query Labels($workspaceId: ID!) { labels(workspaceId: $workspaceId) { ${LABEL_FIELDS} } }`,
        { workspaceId },
        'labels',
      ),
  );

  // ── create_label ──────────────────────────────────────────────────────
  server.registerTool(
    'create_label',
    {
      description:
        'Create a label in a workspace. Names are unique within a workspace. Any member can manage labels.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        name: z.string().describe(NAME_DESCRIPTION),
        color: z
          .string()
          .optional()
          .describe(`${COLOR_DESCRIPTION} (default ${DEFAULT_LABEL_COLOR})`),
      },
    },
    async ({ workspaceId, name, color }) =>
      runGraphqlTool(
        deps,
        'create label',
        `mutation CreateLabel($input: CreateLabelInput!) { createLabel(input: $input) { ${LABEL_FIELDS} } }`,
        { input: { workspaceId, name, color: color ?? DEFAULT_LABEL_COLOR } },
        'createLabel',
      ),
  );

  // ── update_label ──────────────────────────────────────────────────────
  server.registerTool(
    'update_label',
    {
      description: 'Rename or recolor a label. Tasks keep the label.',
      inputSchema: {
        id: z.string().describe('The label ID'),
        name: z.string().optional().describe('New label name, up to 50 characters'),
        color: z.string().optional().describe(`New color. ${COLOR_DESCRIPTION}`),
      },
    },
    async ({ id, name, color }) => {
      if (name === undefined && color === undefined) return toolError('Provide name or color.');
      return runGraphqlTool(
        deps,
        'update label',
        `mutation UpdateLabel($id: ID!, $input: UpdateLabelInput!) { updateLabel(id: $id, input: $input) { ${LABEL_FIELDS} } }`,
        { id, input: { name, color } },
        'updateLabel',
      );
    },
  );

  // ── delete_label ──────────────────────────────────────────────────────
  server.registerTool(
    'delete_label',
    {
      description:
        'Delete a label. It is removed from every task that has it; the tasks themselves are kept. This cannot be undone.',
      inputSchema: {
        id: z.string().describe('The label ID'),
      },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'delete label',
        'mutation DeleteLabel($id: ID!) { deleteLabel(id: $id) }',
        { id },
        'deleteLabel',
        () => ({ deleted: true, id }),
      ),
  );
}
