import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod/v4';
import { type McpToolsDeps, flagExternalTasks, toolError, toolSuccess } from './helpers.js';

export function registerTaskTools(server: McpServer, deps: McpToolsDeps): void {
  // The resolver links CREATED_FROM only when the source task exists in the
  // same workspace, and silently skips it otherwise. Check up front so callers
  // get an error instead of a task with no link.
  async function checkSourceTask(sourceTaskId: string, workspaceId: string) {
    const json = await deps.graphql(
      'query SourceTask($id: ID!) { task(id: $id) { workspace { id } } }',
      { id: sourceTaskId },
    );
    const task = json.data?.task as { workspace: { id: string } } | null | undefined;
    if (task?.workspace.id === workspaceId) return null;
    return toolError(
      `sourceTaskId ${sourceTaskId} is not the UUID of a task in workspace ${workspaceId}.`,
    );
  }

  server.registerTool(
    'create_task',
    {
      description: 'Create a new task in a workspace.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        title: z.string().describe('Task title'),
        description: z.string().optional().describe('Task description'),
        status: z
          .enum(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED'])
          .optional()
          .describe('Task status'),
        priority: z
          .enum(['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'])
          .optional()
          .describe('Task priority'),
        projectId: z.string().optional().describe('Project ID to associate with'),
        assigneeId: z.string().optional().describe('User ID to assign the task to'),
        labelIds: z
          .array(z.string())
          .optional()
          .describe('Label IDs to set on the task, from list_labels'),
        sourceTaskId: z
          .string()
          .optional()
          .describe(
            'UUID (not display ID) of a task in the same workspace that this task was created from. Adds a CREATED_FROM link.',
          ),
        parentId: z
          .string()
          .optional()
          .describe(
            'UUID (not display ID) of a task in the same workspace to make this task a sub-task of',
          ),
      },
    },
    async ({
      workspaceId,
      title,
      description,
      status,
      priority,
      projectId,
      assigneeId,
      labelIds,
      sourceTaskId,
      parentId,
    }) => {
      const mutation = `
        mutation CreateTask($input: CreateTaskInput!) {
          createTask(input: $input) {
            id displayId title description status priority projectId parentId isExternal
            assignee { id name }
            labels { id name color }
          }
        }
      `;

      try {
        if (sourceTaskId) {
          const sourceError = await checkSourceTask(sourceTaskId, workspaceId);
          if (sourceError) return sourceError;
        }

        const json = await deps.graphql(mutation, {
          input: {
            workspaceId,
            title,
            description,
            status,
            priority,
            projectId,
            assigneeId,
            labelIds,
            sourceTaskId,
            parentId,
          },
        });

        if (json.errors || !json.data?.createTask) {
          return toolError(`Failed to create task: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolSuccess(JSON.stringify(flagExternalTasks(json.data.createTask), null, 2));
      } catch (err) {
        return toolError(`Failed to execute GraphQL operation: ${err}`);
      }
    },
  );

  server.registerTool(
    'update_task',
    {
      description:
        'Update a task by ID. All fields are optional — only provided fields are changed.',
      inputSchema: {
        id: z.string().describe('The task ID'),
        title: z.string().optional().describe('New task title'),
        description: z.string().optional().describe('New task description'),
        status: z
          .enum(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED'])
          .optional()
          .describe('New task status'),
        priority: z
          .enum(['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'])
          .optional()
          .describe('New task priority'),
        projectId: z
          .string()
          .nullable()
          .optional()
          .describe('Project ID to move the task to, or null to clear'),
        assigneeId: z
          .string()
          .nullable()
          .optional()
          .describe('User ID to assign the task to, or null to unassign'),
        labelIds: z
          .array(z.string())
          .optional()
          .describe(
            "Label IDs to set on the task. Replaces the task's labels; [] removes them all",
          ),
        parentId: z
          .string()
          .nullable()
          .optional()
          .describe(
            'UUID of a task in the same workspace to make this task a sub-task of, or null to make it a top-level task. The parent cannot be the task itself or one of its sub-tasks.',
          ),
      },
    },
    async ({
      id,
      title,
      description,
      status,
      priority,
      projectId,
      assigneeId,
      labelIds,
      parentId,
    }) => {
      const mutation = `
        mutation UpdateTask($id: ID!, $input: UpdateTaskInput!) {
          updateTask(id: $id, input: $input) {
            id displayId title description status priority projectId parentId isExternal
            assignee { id name }
            labels { id name color }
          }
        }
      `;

      try {
        const json = await deps.graphql(mutation, {
          id,
          input: {
            title,
            description,
            status,
            priority,
            projectId,
            assigneeId,
            labelIds,
            parentId,
          },
        });

        if (json.errors || !json.data?.updateTask) {
          return toolError(`Failed to update task: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolSuccess(JSON.stringify(flagExternalTasks(json.data.updateTask), null, 2));
      } catch (err) {
        return toolError(`Failed to execute GraphQL operation: ${err}`);
      }
    },
  );

  server.registerTool(
    'delete_task',
    {
      description:
        'Delete (archive) a task by ID. It drops out of task lists and searches, and nothing restores it through the API.',
      inputSchema: {
        id: z.string().describe('The task ID to delete'),
      },
    },
    async ({ id }) => {
      const mutation = `
        mutation ArchiveTask($id: ID!) {
          archiveTask(id: $id) {
            id archivedAt
          }
        }
      `;

      try {
        const json = await deps.graphql(mutation, { id });

        if (json.errors || !json.data?.archiveTask) {
          return toolError(`Failed to delete task: ${JSON.stringify(json.errors ?? 'no data')}`);
        }

        return toolSuccess(JSON.stringify(json.data.archiveTask, null, 2));
      } catch (err) {
        return toolError(`Failed to execute GraphQL operation: ${err}`);
      }
    },
  );
}
