import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { type McpToolsDeps, runGraphqlTool, toolError } from './helpers.js';

// This file is the same in backend/src/mcp/tools/ and web/src/shared/hooks/mcp-tools/.

const COMMENT_FIELDS =
  'attachments { id filename mimeType kind byteSize } id body headline authorLabel author { id name } createdAt';

const SUBJECT = {
  taskId: z.string().optional().describe('The task ID'),
  projectId: z.string().optional().describe('The project ID'),
  decisionId: z.string().optional().describe('The decision ID, or its display ID such as ORCA-D3'),
};

type Subject = { taskId?: string; projectId?: string; decisionId?: string };

/** The one subject named, or an error when there are none or several. */
function oneSubject(subject: Subject) {
  const named = Object.entries(subject).filter(([, id]) => id != null);
  if (named.length !== 1) return toolError('Give exactly one of taskId, projectId and decisionId.');
  const [field, id] = named[0];
  return { field: field as keyof Subject, id: id as string };
}

const SUBJECT_QUERIES: Record<keyof Subject, { root: string; type: string }> = {
  taskId: { root: 'task', type: 'Task' },
  projectId: { root: 'project', type: 'Project' },
  decisionId: { root: 'decision', type: 'Decision' },
};

export function registerCommentTools(server: McpServer, deps: McpToolsDeps): void {
  // ── add_comment ───────────────────────────────────────────────────────
  server.registerTool(
    'add_comment',
    {
      description:
        "Add a comment to one task, project or decision, such as a log line about what you did, without rewriting its description. Comments can't be edited or deleted, and adding one doesn't change the task's updatedAt. Give exactly one of taskId, projectId and decisionId.",
      inputSchema: {
        uploadIds: z
          .array(z.string())
          .max(8)
          .optional()
          .describe(
            'Staged upload IDs for this parent from prepare_attachment_upload: up to 5 images and 3 other files, 30 MiB in all',
          ),
        ...SUBJECT,
        body: z.string().describe('The comment, in Markdown. Up to 20,000 characters.'),
        headline: z
          .string()
          .optional()
          .describe('Optional one-line plain-text summary. Up to 120 characters.'),
        authorLabel: z
          .string()
          .optional()
          .describe(
            "Who is writing, when that isn't the signed-in person, such as your agent's or loop's name. Up to 100 characters.",
          ),
      },
    },
    async ({ body, headline, authorLabel, uploadIds, ...subject }) => {
      const named = oneSubject(subject);
      if ('isError' in named) return named;
      return runGraphqlTool(
        deps,
        'add comment',
        `mutation AddComment($input: AddCommentInput!) { addComment(input: $input) { ${COMMENT_FIELDS} } }`,
        { input: { [named.field]: named.id, body, headline, authorLabel, uploadIds } },
        'addComment',
      );
    },
  );

  // ── list_comments ─────────────────────────────────────────────────────
  server.registerTool(
    'list_comments',
    {
      description:
        'List the comments on one task, project or decision, newest first. Give exactly one of taskId, projectId and decisionId.',
      inputSchema: {
        ...SUBJECT,
        since: z
          .string()
          .optional()
          .describe('Only comments added after this time, as an ISO 8601 timestamp'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Maximum number of comments to return (default 50, at most 200)'),
      },
    },
    async ({ since, limit, ...subject }) => {
      const named = oneSubject(subject);
      if ('isError' in named) return named;
      const { root, type } = SUBJECT_QUERIES[named.field];
      return runGraphqlTool(
        deps,
        'list comments',
        `query ${type}Comments($id: ID!, $first: Int, $since: DateTime) {
          ${root}(id: $id) { comments(first: $first, since: $since) { ${COMMENT_FIELDS} } }
        }`,
        { id: named.id, first: limit ?? 50, since },
        root,
        (value) => (value as { comments: unknown }).comments,
      );
    },
  );
}
