import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import {
  type McpToolsDeps,
  graphqlRequest,
  resolveToken,
  toolError,
  toolSuccess,
  flagExternalTasks,
} from './helpers.js';

/** Fields of each task in a list_sub_tasks tree. */
const SUB_TASK_FIELDS = 'id displayId title status priority isExternal';

/**
 * The `subTasks` selection, nested `depth` levels deep. The deepest level also
 * asks for its sub-tasks' IDs, so the caller can see where the tree goes on.
 */
function subTaskSelection(depth: number): string {
  const inner = depth > 1 ? subTaskSelection(depth - 1) : 'subTasks { id }';
  return `subTasks { ${SUB_TASK_FIELDS} ${inner} }`;
}

export function registerRelationshipTools(server: McpServer, deps: McpToolsDeps): void {
  server.registerTool(
    'link_tasks',
    {
      description: 'Create a relationship (link) between two tasks.',
      inputSchema: {
        sourceTaskId: z.string().describe('The source task UUID'),
        targetTaskId: z.string().describe('The target task UUID'),
        type: z
          .enum(['BLOCKS', 'RELATES_TO', 'DUPLICATES'])
          .describe(
            'Relationship type: BLOCKS (source blocks target), RELATES_TO (bidirectional), DUPLICATES (source duplicates target)',
          ),
      },
    },
    async ({ sourceTaskId, targetTaskId, type }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation CreateTaskRelationship($input: CreateTaskRelationshipInput!) {
          createTaskRelationship(input: $input) {
            id type displayType
            relatedTask { id displayId title status isExternal }
            createdAt
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, {
          input: { sourceTaskId, targetTaskId, type },
        });

        if (json.errors || !json.data?.createTaskRelationship) {
          return toolError(
            `Failed to create task relationship: ${JSON.stringify(json.errors ?? 'no data')}`,
          );
        }

        return toolSuccess(
          JSON.stringify(flagExternalTasks(json.data.createTaskRelationship), null, 2),
        );
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );

  server.registerTool(
    'unlink_tasks',
    {
      description: 'Remove a relationship (link) between tasks.',
      inputSchema: {
        id: z.string().describe('The relationship ID to remove'),
      },
    },
    async ({ id }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const mutation = `
        mutation RemoveTaskRelationship($id: ID!) {
          removeTaskRelationship(id: $id)
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, mutation, { id });

        if (json.errors || !json.data?.removeTaskRelationship) {
          return toolError(
            `Failed to remove task relationship: ${JSON.stringify(json.errors ?? 'no data')}`,
          );
        }

        return toolSuccess('Task relationship removed.');
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );

  server.registerTool(
    'list_task_links',
    {
      description: 'List all relationships (links) for a given task.',
      inputSchema: {
        taskId: z.string().describe('The task UUID to list relationships for'),
      },
    },
    async ({ taskId }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const query = `
        query TaskRelationships($id: ID!) {
          task(id: $id) {
            id displayId
            relationships {
              id type displayType
              relatedTask { id displayId title status isExternal }
              createdAt
            }
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, query, { id: taskId });

        if (json.errors || !json.data?.task) {
          return toolError(
            `Failed to list task relationships: ${JSON.stringify(json.errors ?? 'no data')}`,
          );
        }

        return toolSuccess(JSON.stringify(flagExternalTasks(json.data.task), null, 2));
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );

  server.registerTool(
    'list_sub_tasks',
    {
      description:
        "List a task's sub-tasks, and its parent if it has one. Set depth to include sub-tasks of sub-tasks. Archived sub-tasks are left out. To create a sub-task, pass parentId to create_task; to move a task under another or make it top-level, pass parentId to update_task.",
      inputSchema: {
        taskId: z.string().describe('The task UUID'),
        depth: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe(
            'How many levels of sub-tasks to include (1 to 5, default 1). The deepest level lists only the IDs of its own sub-tasks.',
          ),
      },
    },
    async ({ taskId, depth }) => {
      const token = resolveToken(deps.getToken);
      if (typeof token !== 'string') return token;

      const query = `
        query SubTasks($id: ID!) {
          task(id: $id) {
            id displayId title status isExternal
            parent { id displayId title status isExternal }
            ${subTaskSelection(depth ?? 1)}
          }
        }
      `;

      try {
        const json = await graphqlRequest(deps.backendUrl, token, query, { id: taskId });

        if (json.errors || !json.data?.task) {
          return toolError(`Failed to list sub-tasks: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolSuccess(JSON.stringify(flagExternalTasks(json.data.task), null, 2));
      } catch (err) {
        return toolError(`Failed to reach Orca backend: ${err}`);
      }
    },
  );
}
