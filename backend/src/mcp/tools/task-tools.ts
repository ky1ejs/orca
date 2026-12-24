import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import {
  type McpToolsDeps,
  flagExternalTasks,
  runGraphqlTool,
  toolError,
  toolJson,
} from './helpers.js';
import {
  CREATE_TASK_SELECTION,
  FULL_UPDATE_TASK_SELECTION,
  type UpdatedItem,
  presentUpdate,
  updateTaskSelection,
} from './task-replies.js';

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
      description:
        'Create a new task in a workspace. Returns the new task with its updatedAt, and its description as descriptionLength rather than the text sent.',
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
          createTask(input: $input) { ${CREATE_TASK_SELECTION} }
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

        return toolJson(flagExternalTasks(presentUpdate(json.data.createTask as UpdatedItem)));
      } catch (err) {
        return toolError(`Failed to execute GraphQL operation: ${err}`);
      }
    },
  );

  server.registerTool(
    'update_task',
    {
      description:
        "Update a task by ID. All fields are optional; only the ones given change. Returns the task's id, displayId, isExternal and new updatedAt, and only the parts the call changed: a new or appended description as its descriptionLength, and metadata as just the keys the call named (null for a removed key). Pass full to get the whole task back instead.",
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
        descriptionAppend: z
          .string()
          .optional()
          .describe(
            "Text to add to the end of the description, on a new line, without rewriting the rest. Can't be given with description. To log progress without touching the description, use add_comment.",
          ),
        ifUpdatedAt: z
          .string()
          .optional()
          .describe(
            "The task's updatedAt from when you read it, as returned by get_task. The update fails with a CONFLICT error, changing nothing, if the task has changed since; read it again and retry.",
          ),
        metadata: z
          .record(z.string(), z.union([z.string(), z.number()]).nullable())
          .optional()
          .describe(
            'Keys to set in the task\'s metadata, such as {"owner": "loop-7", "round": "2"}. Merged key by key: keys not named are kept, and a null value removes its key. Keys are up to 100 letters, digits and . _ : - characters; values are strings or numbers (kept as text) up to 2,000 characters; a task holds up to 50 keys.',
          ),
        full: z
          .boolean()
          .optional()
          .describe(
            'Return the whole task (title, description, status, priority, project, parent, assignee, labels, metadata) rather than only what changed',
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
      descriptionAppend,
      ifUpdatedAt,
      metadata,
      full,
    }) => {
      const input = {
        title,
        description,
        status,
        priority,
        projectId,
        assigneeId,
        labelIds,
        parentId,
        descriptionAppend,
        ifUpdatedAt,
        metadata: metadata
          ? Object.entries(metadata).map(([key, value]) => ({
              key,
              value: value === null ? null : String(value),
            }))
          : undefined,
      };
      const selection = full ? FULL_UPDATE_TASK_SELECTION : updateTaskSelection(input);
      const mutation = `
        mutation UpdateTask($id: ID!, $input: UpdateTaskInput!) {
          updateTask(id: $id, input: $input) { ${selection} }
        }
      `;

      return runGraphqlTool(deps, 'update task', mutation, { id, input }, 'updateTask', (task) =>
        flagExternalTasks(
          full ? task : presentUpdate(task as UpdatedItem, metadata && Object.keys(metadata)),
        ),
      );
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

        return toolJson(json.data.archiveTask);
      } catch (err) {
        return toolError(`Failed to execute GraphQL operation: ${err}`);
      }
    },
  );
}
