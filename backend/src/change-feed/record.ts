import type { Prisma } from '../__generated__/prisma/client.js';
import { describeChange, resolveEventData, type Change } from '../outgoing-webhooks/events.js';
import type { ChangeTopics } from '../pubsub.js';

/**
 * Records a transaction's changes in each workspace's change feed, in that
 * transaction (docs/decisions/0022-change-feed.md).
 *
 * writeChanges calls this last, after every other write, so bumping the
 * workspace's ChangeFeedHead is the last lock the transaction takes. The head
 * stays locked until the transaction commits, so a second writer in the same
 * workspace waits there and numbers its events after the first commits: events
 * become visible in seq order, with no gaps. Taking no other lock after the
 * head means a transaction holding it never waits on another one, so it can't
 * be part of a deadlock.
 */
export async function recordChanges(
  db: Prisma.TransactionClient,
  changes: Change[],
  now: Date = new Date(),
): Promise<void> {
  if (changes.length === 0) return;
  const byWorkspace = new Map<string, { change: Change; described: Described }[]>();
  for (const change of changes) {
    const described = describeChange(change);
    const items = byWorkspace.get(described[1]) ?? [];
    items.push({ change, described });
    byWorkspace.set(described[1], items);
  }
  // Decision data shows a display ID, which needs the workspace's slug.
  const slugIds = [...byWorkspace]
    .filter(([, items]) => items.some(({ described }) => typeof described[2] === 'function'))
    .map(([workspaceId]) => workspaceId);
  const slugs = new Map(
    slugIds.length === 0
      ? []
      : (
          await db.workspace.findMany({
            where: { id: { in: slugIds } },
            select: { id: true, slug: true },
          })
        ).map((workspace) => [workspace.id, workspace.slug]),
  );

  const rows: Prisma.ChangeEventCreateManyInput[] = [];
  // One order for every transaction, so two that touch the same workspaces
  // can't each hold the head the other needs.
  for (const workspaceId of [...byWorkspace.keys()].sort()) {
    const items = byWorkspace.get(workspaceId)!;
    const { seq } = await db.changeFeedHead.upsert({
      where: { workspaceId },
      create: { workspaceId, seq: items.length },
      update: { seq: { increment: items.length } },
      select: { seq: true },
    });
    let next = seq - items.length;
    for (const {
      change,
      described: [eventType, , data],
    } of items) {
      rows.push({
        workspaceId,
        seq: ++next,
        eventType,
        ...subjects(change),
        data: JSON.stringify(resolveEventData(data, slugs.get(workspaceId) ?? '')),
        createdAt: now,
      });
    }
  }
  await db.changeEvent.createMany({ data: rows });
}

type Described = ReturnType<typeof describeChange>;

type Subjects = { taskId?: string | null; projectId?: string | null; decisionId?: string | null };

/** What each change is about, for the feed's taskIds, projectIds and decisionIds filters. */
const TOPIC_SUBJECTS: {
  [K in keyof ChangeTopics]: (event: ChangeTopics[K][0]) => Subjects;
} = {
  taskChanged: (task) => ({ taskId: task.id, projectId: task.projectId }),
  taskDeleted: (task) => ({ taskId: task.id }),
  projectChanged: (project) => ({ projectId: project.id }),
  initiativeChanged: () => ({}),
  decisionChanged: (decision) => ({ decisionId: decision.id }),
  commentAdded: (comment) => ({
    taskId: comment.taskId,
    projectId: comment.projectId,
    decisionId: comment.decisionId,
  }),
};

function subjects({ topic, event }: Change): Subjects {
  return (TOPIC_SUBJECTS[topic] as (event: Change['event']) => Subjects)(event);
}
