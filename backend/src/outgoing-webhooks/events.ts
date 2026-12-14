import type {
  Comment,
  Decision,
  Initiative,
  OutgoingWebhookDelivery,
  PrismaClient,
  Project,
  Task,
  WebhookEventType,
} from '../__generated__/prisma/client.js';
import type { PubSubLike } from '../context.js';
import { decisionDisplayId } from '../schema/decision-display-id.js';
import { kickWebhookSender } from './config.js';

/**
 * Payloads are thin: ids and state, not titles or bodies, so a receiver
 * fetches what it needs with the caller's own access and nothing sensitive
 * waits in the delivery table (docs/webhooks.md).
 */

/** Each event type's name on the wire, in `type` and the delivery record. */
const WIRE_EVENT_NAMES = {
  TASK_CHANGED: 'task.changed',
  TASK_DELETED: 'task.deleted',
  PROJECT_CHANGED: 'project.changed',
  INITIATIVE_CHANGED: 'initiative.changed',
  DECISION_CHANGED: 'decision.changed',
  COMMENT_ADDED: 'comment.added',
} as const satisfies Record<WebhookEventType, string>;

/** Sent when a webhook is created, its URL changes, or someone pings it. */
const PING_EVENT = 'webhook.ping';

export function taskData(task: Task) {
  return {
    id: task.id,
    displayId: task.displayId,
    workspaceId: task.workspaceId,
    projectId: task.projectId,
    parentId: task.parentId,
    status: task.status,
    priority: task.priority,
    assigneeId: task.assigneeId,
    isExternal: task.isExternal,
    archivedAt: task.archivedAt,
    updatedAt: task.updatedAt,
  };
}

function projectData(project: Project) {
  return {
    id: project.id,
    workspaceId: project.workspaceId,
    initiativeId: project.initiativeId,
    archivedAt: project.archivedAt,
    updatedAt: project.updatedAt,
  };
}

function initiativeData(initiative: Initiative) {
  return {
    id: initiative.id,
    workspaceId: initiative.workspaceId,
    archivedAt: initiative.archivedAt,
    updatedAt: initiative.updatedAt,
  };
}

function decisionData(decision: Decision, workspaceSlug: string) {
  return {
    id: decision.id,
    displayId: decisionDisplayId(workspaceSlug, decision.number),
    workspaceId: decision.workspaceId,
    status: decision.status,
    deciderId: decision.deciderId,
    createdById: decision.createdById,
    askerType: decision.askerType,
    chosenOption: decision.chosenOption,
    answeredAt: decision.answeredAt,
    acknowledgedAt: decision.acknowledgedAt,
    updatedAt: decision.updatedAt,
  };
}

function commentData(comment: Comment) {
  return {
    id: comment.id,
    workspaceId: comment.workspaceId,
    taskId: comment.taskId,
    projectId: comment.projectId,
    decisionId: comment.decisionId,
    authorId: comment.authorId,
    authorLabel: comment.authorLabel,
    createdAt: comment.createdAt,
  };
}

/** The exact body Orca posts, which the signature covers. */
export function eventBody(type: string, data: object, now: Date = new Date()): string {
  return JSON.stringify({ type, timestamp: now.toISOString(), data });
}

/**
 * Queues one delivery of an event for every enabled webhook in the workspace
 * that subscribes to it and whose creator is still a member, so a webhook
 * never tells someone about a workspace they've left.
 */
export async function enqueueEvent(
  prisma: PrismaClient,
  workspaceId: string,
  eventType: WebhookEventType,
  data: object | ((workspaceSlug: string) => object),
): Promise<number> {
  const webhooks = await prisma.outgoingWebhook.findMany({
    where: {
      workspaceId,
      events: { has: eventType },
      disabledAt: null,
      workspace: { deletedAt: null },
      createdBy: { memberships: { some: { workspaceId } } },
    },
    select: { id: true, workspace: { select: { slug: true } } },
  });
  if (webhooks.length === 0) return 0;
  const type = WIRE_EVENT_NAMES[eventType];
  const payload = eventBody(
    type,
    typeof data === 'function' ? data(webhooks[0].workspace.slug) : data,
  );
  await prisma.outgoingWebhookDelivery.createMany({
    data: webhooks.map((webhook) => ({ webhookId: webhook.id, eventType: type, payload })),
  });
  kickWebhookSender();
  return webhooks.length;
}

/** Queues a ping to one webhook. */
export async function enqueuePing(
  prisma: PrismaClient,
  webhook: { id: string; workspaceId: string },
): Promise<OutgoingWebhookDelivery> {
  const delivery = await prisma.outgoingWebhookDelivery.create({
    data: {
      webhookId: webhook.id,
      eventType: PING_EVENT,
      payload: eventBody(PING_EVENT, { webhookId: webhook.id, workspaceId: webhook.workspaceId }),
    },
  });
  kickWebhookSender();
  return delivery;
}

/**
 * Turns pubsub events into queued deliveries for as long as the server runs.
 * A failure to queue is logged, never thrown into the code that published.
 */
export function listenForWebhookEvents(prisma: PrismaClient, pubsub: PubSubLike): void {
  const queue = (
    workspaceId: string,
    type: WebhookEventType,
    data: Parameters<typeof enqueueEvent>[3],
  ) => {
    enqueueEvent(prisma, workspaceId, type, data).catch((err) =>
      console.error(`webhooks:enqueue ${WIRE_EVENT_NAMES[type]} failed`, err),
    );
  };
  const listen = async <T>(iterator: AsyncIterable<T>, handle: (payload: T) => void) => {
    for await (const payload of iterator) handle(payload);
  };
  void listen(pubsub.subscribe('taskChanged'), (task) =>
    queue(task.workspaceId, 'TASK_CHANGED', taskData(task)),
  );
  void listen(pubsub.subscribe('taskDeleted'), (task) =>
    queue(task.workspaceId, 'TASK_DELETED', { id: task.id, workspaceId: task.workspaceId }),
  );
  void listen(pubsub.subscribe('projectChanged'), (project) =>
    queue(project.workspaceId, 'PROJECT_CHANGED', projectData(project)),
  );
  void listen(pubsub.subscribe('initiativeChanged'), (initiative) =>
    queue(initiative.workspaceId, 'INITIATIVE_CHANGED', initiativeData(initiative)),
  );
  void listen(pubsub.subscribe('decisionChanged'), (decision) =>
    queue(decision.workspaceId, 'DECISION_CHANGED', (slug) => decisionData(decision, slug)),
  );
  void listen(pubsub.subscribe('commentAdded'), (comment) =>
    queue(comment.workspaceId, 'COMMENT_ADDED', commentData(comment)),
  );
}
