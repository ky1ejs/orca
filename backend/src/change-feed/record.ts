import type { Prisma } from '../__generated__/prisma/client.js';
import { describeChange, resolveEventData, type Change } from '../outgoing-webhooks/events.js';
import type { ChangeTopics } from '../pubsub.js';

/**
 * Records a transaction's changes in each workspace's change feed, in that
 * transaction (docs/decisions/0024-change-feed.md).
 *
 * writeChanges calls this last, after every other write, so bumping the
 * workspace's ChangeFeedHead is the last lock the transaction takes. The head
 * stays locked until the transaction commits, so a second writer in the same
 * workspace waits there and numbers its events after the first commits: events
 * become visible in seq order, with no gaps. Taking no other lock after the
 * head (bumpHead says how creating one avoids its foreign key's lock) means a
 * transaction holding it never waits on another one, so it can't be part of a
 * deadlock.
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
    const seq = await bumpHead(db, workspaceId, items.length);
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

/**
 * Takes `count` numbers from the workspace's head and returns the last one.
 *
 * Updating an existing head row checks no foreign key, so it takes no lock
 * besides the row's own. Creating the row does: its foreign key check needs a
 * key share on the Workspace row, which a write that locks the workspace
 * (lockWorkspaceForParentChange in schema/sub-task.ts) may hold while it waits
 * for this head. So the first write in a workspace takes that key share before
 * it creates the head, holding nothing on the head yet. Workspaces get their
 * head when they are created, and the migration made one for every workspace
 * that existed, so this path is only a fallback.
 */
async function bumpHead(
  db: Prisma.TransactionClient,
  workspaceId: string,
  count: number,
): Promise<number> {
  const [bumped] = await db.changeFeedHead.updateManyAndReturn({
    where: { workspaceId },
    data: { seq: { increment: count } },
    select: { seq: true },
  });
  if (bumped) return bumped.seq;
  await db.$queryRaw`SELECT 1 FROM "Workspace" WHERE "id" = ${workspaceId} FOR KEY SHARE`;
  const { seq } = await db.changeFeedHead.upsert({
    where: { workspaceId },
    create: { workspaceId, seq: count },
    update: { seq: { increment: count } },
    select: { seq: true },
  });
  return seq;
}

type Described = ReturnType<typeof describeChange>;

type Subjects = { taskId?: string | null; projectId?: string | null; decisionId?: string | null };

/** What each change is about, for the feed's taskIds, projectIds and decisionIds filters. */
const TOPIC_SUBJECTS: {
  [K in keyof ChangeTopics]: (event: ChangeTopics[K][0]) => Subjects;
} = {
  taskChanged: (task) => ({ taskId: task.id, projectId: task.projectId }),
  taskDeleted: (task) => ({ taskId: task.id, projectId: task.projectId }),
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
