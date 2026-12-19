import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { type McpToolsDeps, runGraphqlTool } from './helpers.js';

const EVENT_TYPES = [
  'TASK_CHANGED',
  'TASK_DELETED',
  'PROJECT_CHANGED',
  'INITIATIVE_CHANGED',
  'DECISION_CHANGED',
  'COMMENT_ADDED',
] as const;
const IDS = z.array(z.string()).max(100).optional();

interface FeedEvent {
  taskId?: string | null;
  projectId?: string | null;
  decisionId?: string | null;
  data: string;
}

/** Drops the ids an event doesn't have, and gives its data as JSON rather than a string. */
function presentFeed(value: unknown) {
  const feed = value as { events: FeedEvent[] };
  return {
    ...feed,
    events: feed.events.map(({ taskId, projectId, decisionId, data, ...event }) => ({
      ...event,
      ...(taskId && { taskId }),
      ...(projectId && { projectId }),
      ...(decisionId && { decisionId }),
      data: JSON.parse(data) as unknown,
    })),
  };
}

export function registerChangeTools(server: McpServer, deps: McpToolsDeps): void {
  // ── list_changes ──────────────────────────────────────────────────────
  server.registerTool(
    'list_changes',
    {
      description:
        "Read a workspace's changes after a cursor, oldest first, to learn what changed since you last looked in one call however many items you watch. Call it without after to get the current cursor, then pass the cursor each reply returns; nothing that happens between calls is skipped. To wait for a change, poll the GraphQL query changes from a script rather than calling this in a loop (get_docs topic changes). Events hold ids and state only, the same data as webhooks; fetch details with the other tools. missedEvents means events were deleted (after a week) before you read them: read the items you watch again.",
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        after: z
          .string()
          .optional()
          .describe('The cursor from your last call. Leave it out to get the current cursor.'),
        events: z
          .array(z.enum(EVENT_TYPES))
          .optional()
          .describe(
            'Only these events: TASK_CHANGED, TASK_DELETED, PROJECT_CHANGED, INITIATIVE_CHANGED, DECISION_CHANGED, COMMENT_ADDED',
          ),
        taskIds: IDS.describe(
          "Only events about these tasks (IDs or display IDs such as ORCA-42), comments on them included. With projectIds or decisionIds, events about any of them. To keep polling, pass IDs: a deleted task's display ID names nothing and fails the call.",
        ),
        projectIds: IDS.describe('Only events about these projects, their tasks and comments'),
        decisionIds: IDS.describe(
          'Only events about these decisions (IDs or display IDs such as ORCA-D3), comments on them included. To keep polling, pass IDs.',
        ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe(
            'At most this many events (default 50, up to 200); hasMore says when more matched',
          ),
      },
    },
    async ({ workspaceId, after, events, taskIds, projectIds, decisionIds, limit }) =>
      runGraphqlTool(
        deps,
        'list changes',
        'query Changes($workspaceId: ID!, $after: String, $events: [WebhookEventType!], $taskIds: [ID!], $projectIds: [ID!], $decisionIds: [ID!], $first: Int) { changes(workspaceId: $workspaceId, after: $after, events: $events, taskIds: $taskIds, projectIds: $projectIds, decisionIds: $decisionIds, first: $first) { events { cursor event occurredAt taskId projectId decisionId data } cursor hasMore missedEvents } }',
        { workspaceId, after, events, taskIds, projectIds, decisionIds, first: limit },
        'changes',
        presentFeed,
      ),
  );
}
