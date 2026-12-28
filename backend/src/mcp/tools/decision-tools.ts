import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { type McpToolsDeps, flagExternalTasks, runGraphqlTool, toolError } from './helpers.js';

// This file is the same in backend/src/mcp/tools/ and web/src/shared/hooks/mcp-tools/.

const DECISION_FIELDS = `id displayId number question title kind background status
  options { key title consequence } recommendedOption recommendationReason
  askedBy { type name user { id name } } decider { id name }
  attachments { id filename mimeType kind byteSize } chosenOption answer noneOfTheOptions answeredBy { id name } answeredAt
  acknowledgedAt acknowledgedBy { id name }
  earlierAnswers { attachments { id filename mimeType kind byteSize } chosenOption chosenOptionTitle answer noneOfTheOptions answeredBy { id name } answeredAt
    reopenedBy { id name } reopenedAt }
  blockedTasks { id displayId title status isExternal }
  blockedProjects { id name }
  workspace { id slug } createdAt updatedAt`;

const DECISION_LIST_FIELDS = `id displayId question title kind status askedBy { type name } decider { id name }
  chosenOption noneOfTheOptions answeredAt acknowledgedAt blockedTasks { id displayId } blockedProjects { id name }
  workspace { id slug } createdAt`;

const DECISION_STATUS_FIELDS =
  'id displayId title kind status chosenOption answer noneOfTheOptions answeredAt acknowledgedAt';

const DECISION_ID = z.string().describe('The decision ID, or its display ID such as ORCA-D3');

// JSON Schema measures maxLength in Unicode code points.
const TITLE_LENGTH = 80;
const TITLE = z
  .string()
  .refine(
    (title) => [...title.trim()].length <= TITLE_LENGTH,
    'The title is longer than 80 characters',
  )
  .meta({ maxLength: TITLE_LENGTH });

const OPTIONS = z
  .array(
    z.object({
      title: z.string().describe('The choice, in a few words'),
      consequence: z.string().optional().describe('What choosing it sets off'),
    }),
  )
  .max(10)
  .describe('The choices, in order. They get the keys A, B, C and so on.');

const presentDecision = (value: unknown) => flagExternalTasks(value);

export function registerDecisionTools(server: McpServer, deps: McpToolsDeps): void {
  // ── create_decision ───────────────────────────────────────────────────
  server.registerTool(
    'create_decision',
    {
      description:
        'Ask a workspace member to make a decision. Records the question, optional short title and kind (choose, approve, do or check), who asks (a person, an agent or a bot), the member who answers it (the decider), the options with an optional recommendation, and the tasks and projects that wait on the answer. The decider sees it in Orca under Decisions.',
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        question: z.string().describe('What is being asked, as one question'),
        title: TITLE.optional().describe('A short title, up to 80 characters'),
        kind: z
          .enum(['CHOOSE', 'APPROVE', 'DO', 'CHECK'])
          .optional()
          .describe('The kind of decision; omitted counts as CHOOSE'),
        background: z
          .string()
          .optional()
          .describe('Markdown the decider needs to answer: what happened and what was tried'),
        options: OPTIONS.optional(),
        recommendedOption: z
          .string()
          .optional()
          .describe('The key of the option you recommend, such as A'),
        recommendationReason: z.string().optional().describe('Why you recommend it'),
        askerType: z
          .enum(['PERSON', 'AGENT', 'BOT'])
          .optional()
          .describe('Who asks: AGENT (default), BOT, or PERSON for the signed-in user'),
        askerName: z
          .string()
          .optional()
          .describe(
            'The agent or bot asking, such as a loop or a CI job. Required for AGENT and BOT; leave out for PERSON.',
          ),
        deciderId: z
          .string()
          .describe('The user ID of the member who answers it, from list_workspace_members'),
        blockedTaskIds: z
          .array(z.string())
          .optional()
          .describe('IDs of tasks in the same workspace that wait on the answer'),
        blockedProjectIds: z
          .array(z.string())
          .optional()
          .describe('IDs of projects in the same workspace that wait on the answer'),
      },
    },
    async ({ askerType, ...input }) =>
      runGraphqlTool(
        deps,
        'create decision',
        `mutation CreateDecision($input: CreateDecisionInput!) { createDecision(input: $input) { ${DECISION_FIELDS} } }`,
        { input: { ...input, askerType: askerType ?? 'AGENT' } },
        'createDecision',
        presentDecision,
      ),
  );

  // ── get_decision ──────────────────────────────────────────────────────
  server.registerTool(
    'get_decision',
    {
      description:
        'Get a decision: its short title (or question), kind, question, options, recommendation, decider, status, answer, earlier answers, blocked tasks and newest comments.',
      inputSchema: { id: DECISION_ID },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'get decision',
        `query Decision($id: ID!) { decision(id: $id) { ${DECISION_FIELDS}
          comments(first: 50) { id body headline authorLabel author { id name } createdAt } } }`,
        { id },
        'decision',
        presentDecision,
      ),
  );

  // ── list_decisions ────────────────────────────────────────────────────
  server.registerTool(
    'list_decisions',
    {
      description:
        "List decisions, newest first (answered ones by when they were answered). With workspaceId, that workspace's decisions; without it, the decisions you are the decider for in every workspace. Narrow it with kind, askerName, deciderId, answeredSince, blockedTaskId, blockedProjectId and acknowledged; askerName with acknowledged false lists the answers to your own decisions that you haven't acted on yet. To page, pass the last ID of one page as `after` for the next.",
      inputSchema: {
        workspaceId: z.string().optional().describe('The workspace ID'),
        status: z
          .enum(['OPEN', 'ANSWERED', 'CANCELLED', 'ALL'])
          .optional()
          .describe(
            'Which decisions to list (default OPEN, or ANSWERED with answeredSince or acknowledged)',
          ),
        kind: z
          .enum(['CHOOSE', 'APPROVE', 'DO', 'CHECK'])
          .optional()
          .describe('Only decisions of this kind; unset kinds count as CHOOSE'),
        askerName: z
          .string()
          .optional()
          .describe("Only decisions asked by this agent, bot or person (case doesn't matter)"),
        deciderId: z.string().optional().describe("Only decisions with this decider's user ID"),
        answeredSince: z
          .string()
          .optional()
          .describe('Only decisions answered after this time (ISO 8601)'),
        blockedTaskId: z
          .string()
          .optional()
          .describe('Only decisions that block this task, by ID or display ID such as ORCA-12'),
        blockedProjectId: z
          .string()
          .optional()
          .describe('Only decisions that block this project ID'),
        acknowledged: z
          .boolean()
          .optional()
          .describe(
            'Only answered decisions whose answer the asker has (true) or has not (false) acknowledged with acknowledge_decision',
          ),
        first: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('At most this many, newest first (default 50)'),
        after: z
          .string()
          .optional()
          .describe(
            'The ID of the last decision of the previous page, with the same filters. It still works if that decision has since been answered, cancelled or handed on.',
          ),
      },
    },
    async ({ workspaceId, status, first, after, ...filters }) => {
      const defaultStatus =
        filters.answeredSince || filters.acknowledged !== undefined ? 'ANSWERED' : 'OPEN';
      const variables = {
        status: status === 'ALL' ? null : (status ?? defaultStatus),
        first,
        after,
        filter: filters,
      };
      return workspaceId
        ? runGraphqlTool(
            deps,
            'list decisions',
            `query Decisions($workspaceId: ID!, $status: DecisionStatus, $first: Int, $after: ID, $filter: DecisionFilter) { decisions(workspaceId: $workspaceId, status: $status, first: $first, after: $after, filter: $filter) { ${DECISION_LIST_FIELDS} } }`,
            { workspaceId, ...variables },
            'decisions',
          )
        : runGraphqlTool(
            deps,
            'list decisions',
            `query MyDecisions($status: DecisionStatus, $first: Int, $after: ID, $filter: DecisionFilter) { myDecisions(status: $status, first: $first, after: $after, filter: $filter) { ${DECISION_LIST_FIELDS} } }`,
            variables,
            'myDecisions',
          );
    },
  );

  // ── get_decisions ─────────────────────────────────────────────────────
  server.registerTool(
    'get_decisions',
    {
      description:
        "Check several decisions at once. Returns each one's IDs, title, kind, status, chosen option, answer, noneOfTheOptions, answeredAt and acknowledgedAt. A decision that can't be found comes back with an error in its place.",
      inputSchema: {
        ids: z
          .array(DECISION_ID)
          .min(1)
          .max(50)
          .describe('Decision IDs or display IDs such as ORCA-D3, up to 50'),
      },
    },
    async ({ ids }) =>
      runGraphqlTool(
        deps,
        'get decisions',
        `query DecisionsByIds($ids: [ID!]!) { decisionsByIds(ids: $ids) { ${DECISION_STATUS_FIELDS} } }`,
        { ids },
        'decisionsByIds',
        (value) =>
          (value as Array<unknown>).map(
            (decision, i) => decision ?? { id: ids[i], error: 'Decision not found' },
          ),
      ),
  );

  // ── update_decision ───────────────────────────────────────────────────
  server.registerTool(
    'update_decision',
    {
      description:
        'Change an open decision, including its short title and kind. Answered and cancelled decisions cannot be changed; reopen one first.',
      inputSchema: {
        id: DECISION_ID,
        question: z.string().optional().describe('The new question'),
        title: TITLE.nullable()
          .optional()
          .describe('The short title, up to 80 characters; null clears it'),
        kind: z
          .enum(['CHOOSE', 'APPROVE', 'DO', 'CHECK'])
          .nullable()
          .optional()
          .describe('The kind of decision; null clears it and counts as CHOOSE'),
        background: z.string().optional().describe('The new background, in Markdown'),
        options: OPTIONS.optional(),
        recommendedOption: z
          .string()
          .optional()
          .describe('The key of the recommended option; an empty string clears it'),
        recommendationReason: z.string().optional().describe('Why it is recommended'),
        deciderId: z
          .string()
          .optional()
          .describe(
            'The user ID of the new decider. Only the member who filed it or its decider can change this.',
          ),
        addBlockedTaskIds: z
          .array(z.string())
          .optional()
          .describe('IDs of tasks that now wait on the answer'),
        removeBlockedTaskIds: z
          .array(z.string())
          .optional()
          .describe('IDs of tasks that no longer wait on it'),
        addBlockedProjectIds: z
          .array(z.string())
          .optional()
          .describe('IDs of projects that now wait on the answer'),
        removeBlockedProjectIds: z
          .array(z.string())
          .optional()
          .describe('IDs of projects that no longer wait on it'),
      },
    },
    async ({ id, ...input }) => {
      if (Object.values(input).every((value) => value === undefined)) {
        return toolError('Provide at least one field to change.');
      }
      return runGraphqlTool(
        deps,
        'update decision',
        `mutation UpdateDecision($id: ID!, $input: UpdateDecisionInput!) { updateDecision(id: $id, input: $input) { ${DECISION_FIELDS} } }`,
        { id, input },
        'updateDecision',
        presentDecision,
      );
    },
  );

  // ── answer_decision ───────────────────────────────────────────────────
  server.registerTool(
    'answer_decision',
    {
      description:
        "Record the decider's answer. Only the decider's account can answer. Record only an answer the decider gave you; never choose for them. A decision with options needs chosenOption, or noneOfTheOptions with an answer; ask the decider which it is rather than guess.",
      inputSchema: {
        ifUpdatedAt: z
          .string()
          .optional()
          .describe('Required with uploadIds. Use updatedAt from get_decision before uploading.'),
        uploadIds: z
          .array(z.string())
          .max(8)
          .optional()
          .describe(
            'Staged upload IDs for this parent from prepare_attachment_upload: up to 5 images and 3 other files, 30 MiB in all',
          ),
        id: DECISION_ID,
        chosenOption: z.string().optional().describe('The key of the chosen option, such as A'),
        answer: z
          .string()
          .optional()
          .describe(
            "The answer in the decider's words, or a note on the chosen option. Required when no option is chosen.",
          ),
        noneOfTheOptions: z
          .boolean()
          .optional()
          .describe('True when the decider said none of the options fits. Needs an answer.'),
      },
    },
    async ({ id, chosenOption, answer, noneOfTheOptions, ifUpdatedAt, uploadIds }) =>
      runGraphqlTool(
        deps,
        'answer decision',
        `mutation AnswerDecision($id: ID!, $input: AnswerDecisionInput!) { answerDecision(id: $id, input: $input) { ${DECISION_FIELDS} } }`,
        { id, input: { chosenOption, answer, noneOfTheOptions, ifUpdatedAt, uploadIds } },
        'answerDecision',
        presentDecision,
      ),
  );

  // ── cancel_decision ───────────────────────────────────────────────────
  server.registerTool(
    'cancel_decision',
    {
      description: 'Withdraw an open decision that no longer needs an answer.',
      inputSchema: { id: DECISION_ID },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'cancel decision',
        `mutation CancelDecision($id: ID!) { cancelDecision(id: $id) { ${DECISION_FIELDS} } }`,
        { id },
        'cancelDecision',
        presentDecision,
      ),
  );

  // ── reopen_decision ───────────────────────────────────────────────────
  server.registerTool(
    'reopen_decision',
    {
      description:
        'Open an answered or cancelled decision again, for example to ask a follow-up question: reopen it, then change its question or background with update_decision, or add a comment. Its answer moves to earlierAnswers, so it stays visible, and its acknowledgement is cleared.',
      inputSchema: { id: DECISION_ID },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'reopen decision',
        `mutation ReopenDecision($id: ID!) { reopenDecision(id: $id) { ${DECISION_FIELDS} } }`,
        { id },
        'reopenDecision',
        presentDecision,
      ),
  );

  // ── acknowledge_decision ──────────────────────────────────────────────
  server.registerTool(
    'acknowledge_decision',
    {
      description:
        "Mark an answered decision's answer as read, once you have acted on it. Only the account that filed the decision can, and the decider sees that it was picked up. list_decisions with acknowledged false lists the answers still to act on. Doing it again changes nothing.",
      inputSchema: { id: DECISION_ID },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'acknowledge decision',
        `mutation AcknowledgeDecision($id: ID!) { acknowledgeDecision(id: $id) { ${DECISION_STATUS_FIELDS} } }`,
        { id },
        'acknowledgeDecision',
      ),
  );
}
