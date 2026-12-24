import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import { type McpToolsDeps, runGraphqlTool, toolError } from './helpers.js';

const WEBHOOK_FIELDS =
  'id workspaceId url description events disabledAt disabledReason lastSuccessAt failingSince createdAt updatedAt';
const DELIVERY_FIELDS =
  'id eventType status attempts nextAttemptAt lastAttemptAt responseStatus lastError createdAt deliveredAt';
const EVENT_TYPES = [
  'TASK_CHANGED',
  'TASK_DELETED',
  'PROJECT_CHANGED',
  'INITIATIVE_CHANGED',
  'DECISION_CHANGED',
  'COMMENT_ADDED',
] as const;
const EVENTS_DESCRIPTION =
  'Events to receive: TASK_CHANGED, TASK_DELETED, PROJECT_CHANGED, INITIATIVE_CHANGED, DECISION_CHANGED, COMMENT_ADDED';
const SECRET_NOTE =
  'signingSecret (whsec_...) verifies each request to the Standard Webhooks spec; see get_docs topic webhooks.';

export function registerWebhookTools(server: McpServer, deps: McpToolsDeps): void {
  // ── list_webhooks ─────────────────────────────────────────────────────
  server.registerTool(
    'list_webhooks',
    {
      description:
        "List a workspace's webhooks: your own, or every member's if you own the workspace.",
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
      },
    },
    async ({ workspaceId }) =>
      runGraphqlTool(
        deps,
        'list webhooks',
        `query Webhooks($workspaceId: ID!) { webhooks(workspaceId: $workspaceId) { ${WEBHOOK_FIELDS} } }`,
        { workspaceId },
        'webhooks',
      ),
  );

  // ── get_webhook ───────────────────────────────────────────────────────
  server.registerTool(
    'get_webhook',
    {
      description: `Get a webhook with its signing secret (yours only) and recent deliveries, newest first, to see what was sent and why an attempt failed. ${SECRET_NOTE}`,
      inputSchema: {
        id: z.string().describe('The webhook ID'),
        deliveries: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('How many recent deliveries to return (default 20, up to 100)'),
        status: z
          .enum(['PENDING', 'SUCCEEDED', 'FAILED'])
          .optional()
          .describe('Only deliveries with this status'),
        payloads: z
          .boolean()
          .optional()
          .describe('Include the JSON body of each delivery (default false)'),
      },
    },
    async ({ id, deliveries, status, payloads }) =>
      runGraphqlTool(
        deps,
        'get webhook',
        `query Webhook($id: ID!, $first: Int, $status: WebhookDeliveryStatus) { webhook(id: $id) { ${WEBHOOK_FIELDS} signingSecret deliveries(first: $first, status: $status) { ${DELIVERY_FIELDS}${payloads ? ' payload' : ''} } } }`,
        { id, first: deliveries ?? 20, status },
        'webhook',
      ),
  );

  // ── create_webhook ────────────────────────────────────────────────────
  server.registerTool(
    'create_webhook',
    {
      description: `Register a webhook so Orca POSTs to your https URL when the chosen events happen in a workspace, instead of you polling. Payloads hold ids and state only; fetch details with the other tools. Orca sends a webhook.ping first. ${SECRET_NOTE}`,
      inputSchema: {
        workspaceId: z.string().describe('The workspace ID'),
        url: z
          .string()
          .describe('An https URL on a public host; private and internal addresses are refused'),
        events: z.array(z.enum(EVENT_TYPES)).min(1).describe(EVENTS_DESCRIPTION),
        description: z
          .string()
          .optional()
          .describe('What the webhook is for, up to 200 characters'),
      },
    },
    async ({ workspaceId, url, events, description }) =>
      runGraphqlTool(
        deps,
        'create webhook',
        `mutation CreateWebhook($input: CreateWebhookInput!) { createWebhook(input: $input) { ${WEBHOOK_FIELDS} signingSecret } }`,
        { input: { workspaceId, url, events, description } },
        'createWebhook',
      ),
  );

  // ── update_webhook ────────────────────────────────────────────────────
  server.registerTool(
    'update_webhook',
    {
      description:
        'Change a webhook you created: its URL (which gets a webhook.ping), events or description. enabled false stops deliveries; enabled true turns a disabled webhook back on.',
      inputSchema: {
        id: z.string().describe('The webhook ID'),
        url: z.string().optional().describe('New https URL'),
        events: z.array(z.enum(EVENT_TYPES)).min(1).optional().describe(EVENTS_DESCRIPTION),
        description: z.string().optional().describe('New description; empty clears it'),
        enabled: z.boolean().optional().describe('Turn the webhook off (false) or on (true)'),
      },
    },
    async ({ id, url, events, description, enabled }) => {
      if ([url, events, description, enabled].every((value) => value === undefined)) {
        return toolError('Provide url, events, description or enabled.');
      }
      return runGraphqlTool(
        deps,
        'update webhook',
        `mutation UpdateWebhook($id: ID!, $input: UpdateWebhookInput!) { updateWebhook(id: $id, input: $input) { ${WEBHOOK_FIELDS} } }`,
        { id, input: { url, events, description, enabled } },
        'updateWebhook',
      );
    },
  );

  // ── delete_webhook ────────────────────────────────────────────────────
  server.registerTool(
    'delete_webhook',
    {
      description:
        'Delete a webhook and its delivery records. Its creator or a workspace owner can. This cannot be undone.',
      inputSchema: {
        id: z.string().describe('The webhook ID'),
      },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'delete webhook',
        'mutation DeleteWebhook($id: ID!) { deleteWebhook(id: $id) }',
        { id },
        'deleteWebhook',
        () => ({ deleted: true, id }),
      ),
  );

  // ── rotate_webhook_secret ─────────────────────────────────────────────
  server.registerTool(
    'rotate_webhook_secret',
    {
      description:
        'Give a webhook you created a new signing secret. For 24 hours requests carry signatures from both the new and the old secret, so the receiver can switch over.',
      inputSchema: {
        id: z.string().describe('The webhook ID'),
      },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'rotate webhook secret',
        `mutation RotateWebhookSecret($id: ID!) { rotateWebhookSecret(id: $id) { ${WEBHOOK_FIELDS} signingSecret } }`,
        { id },
        'rotateWebhookSecret',
      ),
  );

  // ── ping_webhook ──────────────────────────────────────────────────────
  server.registerTool(
    'ping_webhook',
    {
      description:
        'Queue a webhook.ping to a webhook you created, to test the receiver. Check the result with get_webhook.',
      inputSchema: {
        id: z.string().describe('The webhook ID'),
      },
    },
    async ({ id }) =>
      runGraphqlTool(
        deps,
        'ping webhook',
        `mutation PingWebhook($id: ID!) { pingWebhook(id: $id) { ${DELIVERY_FIELDS} } }`,
        { id },
        'pingWebhook',
      ),
  );
}
