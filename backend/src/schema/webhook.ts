import { GraphQLError } from 'graphql';
import type { OutgoingWebhook, WebhookEventType } from '../__generated__/prisma/client.js';
import type {
  MutationResolvers,
  QueryResolvers,
  WebhookResolvers,
} from '../__generated__/graphql.js';
import type { ServerContext } from '../context.js';
import { requireWorkspaceAccess } from '../auth/workspace.js';
import { getWebhookConfig, type WebhookConfig } from '../outgoing-webhooks/config.js';
import { enqueuePing } from '../outgoing-webhooks/events.js';
import { disableWebhook } from '../outgoing-webhooks/sender.js';
import { deriveSigningSecret } from '../outgoing-webhooks/signing.js';
import { webhookUrlProblem } from '../outgoing-webhooks/url-policy.js';
import { invalidInput } from './errors.js';

/**
 * Webhooks belong to the member who made them: only they can change one or
 * read its secret, and a workspace owner can also see and delete any. Anyone
 * else gets NOT_FOUND (docs/decisions/0020-outgoing-webhooks.md).
 */

const MAX_WEBHOOKS_PER_WORKSPACE = 25;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_DELIVERIES = 100;
const ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

function notFound(): GraphQLError {
  return new GraphQLError('Webhook not found', { extensions: { code: 'NOT_FOUND' } });
}

function requireConfig(): WebhookConfig {
  const config = getWebhookConfig();
  if (!config) {
    throw new GraphQLError('Webhooks are not set up on this server', {
      extensions: { code: 'WEBHOOKS_UNAVAILABLE' },
    });
  }
  return config;
}

/**
 * A webhook the caller may see: their own, or any in a workspace they own.
 * With `creatorOnly`, only their own.
 */
async function findWebhook(
  context: ServerContext,
  id: string,
  { creatorOnly }: { creatorOnly: boolean },
): Promise<OutgoingWebhook | null> {
  const webhook = await context.prisma.outgoingWebhook.findUnique({
    where: { id },
    include: { workspace: { select: { deletedAt: true } } },
  });
  if (!webhook || webhook.workspace.deletedAt) return null;
  const membership = await context.prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId: webhook.workspaceId, userId: context.userId } },
  });
  if (!membership) return null;
  const isCreator = webhook.createdById === context.userId;
  if (!isCreator && (creatorOnly || membership.role !== 'OWNER')) return null;
  const { workspace: _workspace, ...rest } = webhook;
  return rest;
}

async function requireWebhook(
  context: ServerContext,
  id: string,
  options: { creatorOnly: boolean },
): Promise<OutgoingWebhook> {
  const webhook = await findWebhook(context, id, options);
  if (!webhook) throw notFound();
  return webhook;
}

function checkUrl(url: string, config: WebhookConfig): string {
  const trimmed = url.trim();
  const problem = webhookUrlProblem(trimmed, { allowPrivate: config.allowPrivateUrls });
  if (problem) throw invalidInput(problem);
  return trimmed;
}

function checkEvents(events: WebhookEventType[]): WebhookEventType[] {
  if (events.length === 0) throw invalidInput('Choose at least one event');
  return [...new Set(events)];
}

function checkDescription(description: string | null | undefined): string | null {
  const trimmed = description?.trim() || null;
  if (trimmed && trimmed.length > MAX_DESCRIPTION_LENGTH) {
    throw invalidInput(`description is longer than ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  return trimmed;
}

export const webhookResolvers = {
  Query: {
    webhooks: async (_parent, args, context) => {
      const { role } = await requireWorkspaceAccess(
        context.prisma,
        args.workspaceId,
        context.userId,
      );
      return context.prisma.outgoingWebhook.findMany({
        where: {
          workspaceId: args.workspaceId,
          ...(role !== 'OWNER' && { createdById: context.userId }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    },
    webhook: (_parent, args, context) => findWebhook(context, args.id, { creatorOnly: false }),
  } satisfies Pick<QueryResolvers, 'webhooks' | 'webhook'>,
  Mutation: {
    createWebhook: async (_parent, { input }, context) => {
      const config = requireConfig();
      await requireWorkspaceAccess(context.prisma, input.workspaceId, context.userId);
      const url = checkUrl(input.url, config);
      const events = checkEvents(input.events);
      const description = checkDescription(input.description);
      const count = await context.prisma.outgoingWebhook.count({
        where: { workspaceId: input.workspaceId },
      });
      if (count >= MAX_WEBHOOKS_PER_WORKSPACE) {
        throw invalidInput(
          `A workspace can have at most ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks; delete one first`,
        );
      }
      const webhook = await context.prisma.outgoingWebhook.create({
        data: {
          workspaceId: input.workspaceId,
          createdById: context.userId,
          url,
          events,
          description,
        },
      });
      await enqueuePing(context.prisma, webhook);
      return webhook;
    },
    updateWebhook: async (_parent, { id, input }, context) => {
      const webhook = await requireWebhook(context, id, { creatorOnly: true });
      const config = input.url != null ? requireConfig() : null;
      const url = input.url != null && config ? checkUrl(input.url, config) : undefined;
      const events = input.events != null ? checkEvents(input.events) : undefined;
      const description =
        input.description !== undefined ? checkDescription(input.description) : undefined;
      const turningOn = input.enabled === true && webhook.disabledAt !== null;
      const turningOff = input.enabled === false && webhook.disabledAt === null;

      const updated = await context.prisma.outgoingWebhook.update({
        where: { id },
        data: {
          url,
          events,
          description,
          ...(turningOn && { disabledAt: null, disabledReason: null, failingSince: null }),
        },
      });
      if (turningOff) {
        await disableWebhook(context.prisma, id, 'Turned off by its creator');
        return context.prisma.outgoingWebhook.findUniqueOrThrow({ where: { id } });
      }
      if (url !== undefined && url !== webhook.url && !updated.disabledAt) {
        await enqueuePing(context.prisma, updated);
      }
      return updated;
    },
    deleteWebhook: async (_parent, args, context) => {
      const webhook = await requireWebhook(context, args.id, { creatorOnly: false });
      await context.prisma.outgoingWebhook.deleteMany({ where: { id: webhook.id } });
      return true;
    },
    rotateWebhookSecret: async (_parent, args, context) => {
      requireConfig();
      await requireWebhook(context, args.id, { creatorOnly: true });
      return context.prisma.outgoingWebhook.update({
        where: { id: args.id },
        data: {
          secretVersion: { increment: 1 },
          previousSecretExpiresAt: new Date(Date.now() + ROTATION_GRACE_MS),
        },
      });
    },
    pingWebhook: async (_parent, args, context) => {
      requireConfig();
      const webhook = await requireWebhook(context, args.id, { creatorOnly: true });
      if (webhook.disabledAt) {
        throw invalidInput('The webhook is disabled; turn it back on with updateWebhook first');
      }
      return enqueuePing(context.prisma, webhook);
    },
  } satisfies Pick<
    MutationResolvers,
    'createWebhook' | 'updateWebhook' | 'deleteWebhook' | 'rotateWebhookSecret' | 'pingWebhook'
  >,
  Webhook: {
    createdBy: async (parent, _args, context) => {
      const user = await context.loaders.userById.load(parent.createdById);
      if (!user) throw notFound();
      return user;
    },
    signingSecret: (parent, _args, context) => {
      const config = getWebhookConfig();
      if (!config || parent.createdById !== context.userId) return null;
      return deriveSigningSecret(config.signingKey, parent.id, parent.secretVersion);
    },
    deliveries: (parent, args, context) =>
      context.prisma.outgoingWebhookDelivery.findMany({
        where: { webhookId: parent.id, ...(args.status && { status: args.status }) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: Math.min(Math.max(args.first ?? 20, 1), MAX_DELIVERIES),
      }),
  } satisfies Pick<WebhookResolvers, 'createdBy' | 'signingSecret' | 'deliveries'>,
};
