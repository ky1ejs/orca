import type {
  Comment,
  Decision,
  Initiative,
  OutgoingWebhookDelivery,
  Prisma,
  PrismaClient,
  Project,
  Task,
  WebhookEventType,
} from '../__generated__/prisma/client.js';
import type { ChangeTopics } from '../pubsub.js';
import { decisionDisplayId } from '../schema/decision-display-id.js';
import { getWebhookConfig, kickWebhookSender } from './config.js';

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
    completedAt: project.completedAt,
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

type Event<K extends keyof ChangeTopics> = ChangeTopics[K][0];

/** An event's data, or a function of the workspace's slug that gives it. */
type EventData = object | ((workspaceSlug: string) => object);

/** Each change topic's webhook event, workspace and payload. */
const TOPIC_EVENTS: {
  [K in keyof ChangeTopics]: (event: Event<K>) => [WebhookEventType, string, EventData];
} = {
  taskChanged: (task) => ['TASK_CHANGED', task.workspaceId, taskData(task)],
  taskDeleted: ({ id, workspaceId }) => ['TASK_DELETED', workspaceId, { id, workspaceId }],
  projectChanged: (project) => ['PROJECT_CHANGED', project.workspaceId, projectData(project)],
  initiativeChanged: (initiative) => [
    'INITIATIVE_CHANGED',
    initiative.workspaceId,
    initiativeData(initiative),
  ],
  decisionChanged: (decision) => [
    'DECISION_CHANGED',
    decision.workspaceId,
    (slug) => decisionData(decision, slug),
  ],
  commentAdded: (comment) => ['COMMENT_ADDED', comment.workspaceId, commentData(comment)],
};

/** One change, as writeChanges (changes.ts) records it. */
export type Change = {
  [K in keyof ChangeTopics]: { topic: K; event: Event<K> };
}[keyof ChangeTopics];

/**
 * A change's event type, workspace and data, the same for webhooks and the
 * change feed (change-feed/record.ts). Data that names a decision needs the
 * workspace's slug: resolveEventData fills it in.
 */
export function describeChange({ topic, event }: Change): [WebhookEventType, string, EventData] {
  return (TOPIC_EVENTS[topic] as (event: Change['event']) => [WebhookEventType, string, EventData])(
    event,
  );
}

export function resolveEventData(data: EventData, workspaceSlug: string): object {
  return typeof data === 'function' ? data(workspaceSlug) : data;
}

/**
 * Queues the webhook deliveries for a transaction's changes, in that
 * transaction, so the changes and their deliveries commit together. Each
 * change goes to every enabled webhook in its workspace that subscribes to it
 * and whose creator is still a member, so a webhook never tells someone about
 * a workspace they've left. Queues nothing while webhooks are off.
 */
export async function enqueueChanges(
  db: Prisma.TransactionClient,
  changes: Change[],
  now: Date = new Date(),
): Promise<number> {
  if (!getWebhookConfig() || changes.length === 0) return 0;
  // One lookup per workspace and event type, however many changes share them.
  const groups = new Map<
    string,
    {
      workspaceId: string;
      eventType: WebhookEventType;
      items: { data: EventData; change: Change }[];
    }
  >();
  for (const change of changes) {
    const [eventType, workspaceId, data] = describeChange(change);
    const key = `${workspaceId}:${eventType}`;
    const group = groups.get(key) ?? { workspaceId, eventType, items: [] };
    group.items.push({ data, change });
    groups.set(key, group);
  }
  const rows: Prisma.OutgoingWebhookDeliveryCreateManyInput[] = [];
  for (const { workspaceId, eventType, items } of groups.values()) {
    const webhooks = await db.outgoingWebhook.findMany({
      where: {
        workspaceId,
        events: { has: eventType },
        disabledAt: null,
        workspace: { deletedAt: null },
        createdBy: { memberships: { some: { workspaceId } } },
      },
      select: { id: true, workspace: { select: { slug: true } } },
    });
    if (webhooks.length === 0) continue;
    const type = WIRE_EVENT_NAMES[eventType];
    const slug = webhooks[0].workspace.slug;
    for (const { data, change } of items) {
      const fields = resolveEventData(data, slug);
      const blockers =
        change.topic === 'decisionChanged'
          ? await db.decision.findUniqueOrThrow({
              where: { id: change.event.id },
              select: {
                blockedTasks: {
                  where: { archivedAt: null },
                  select: { id: true, displayId: true },
                  orderBy: { sequenceNumber: 'asc' },
                },
                blockedProjects: {
                  where: { archivedAt: null },
                  select: { id: true },
                  orderBy: [{ name: 'asc' }, { id: 'asc' }],
                },
              },
            })
          : {};
      const payload = eventBody(type, { ...fields, ...blockers }, now);
      for (const webhook of webhooks)
        rows.push({ webhookId: webhook.id, eventType: type, payload });
    }
  }
  if (rows.length === 0) return 0;
  // Lock the webhooks against deletion until this transaction ends, so one
  // deleted since the lookup above is dropped here rather than failing the
  // insert's foreign key, and with it the change. A deletion already under way
  // finishes first, and the row then isn't returned.
  const ids = [...new Set(rows.map((row) => row.webhookId))];
  const kept = new Set(
    (
      await db.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "OutgoingWebhook" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR KEY SHARE`
    ).map((webhook) => webhook.id),
  );
  const live = rows.filter((row) => kept.has(row.webhookId));
  if (live.length > 0) await db.outgoingWebhookDelivery.createMany({ data: live });
  return live.length;
}
