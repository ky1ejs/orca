import type {
  ChangeEvent,
  PrismaClient,
  WebhookEventType,
} from '../__generated__/prisma/client.js';
import { invalidInput } from '../schema/errors.js';

/**
 * Reads a workspace's change feed after a cursor (docs/changes.md). A cursor
 * is an event's seq as a decimal string: events are numbered 1, 2, 3... per
 * workspace and become visible in that order (record.ts), so every event after
 * a cursor is either already visible or not yet written.
 */

const DEFAULT_PAGE = 50;
const MAX_PAGE = 200;
/** Events are kept this long, then deleted oldest first. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface FeedFilter {
  /** Only these event types. */
  events?: WebhookEventType[];
  /** Only events about these tasks, projects or decisions: any of them. */
  taskIds?: string[];
  projectIds?: string[];
  decisionIds?: string[];
}

export interface FeedPage {
  events: ChangeEvent[];
  /** Pass as `after` next time. */
  cursor: string;
  /** More events matched than `first`: ask again straight away. */
  hasMore: boolean;
  /** Events after `after` were deleted before they were read. */
  missedEvents: boolean;
}

function parseCursor(after: string, head: number): number {
  const seq = /^\d{1,15}$/.test(after) ? Number(after) : NaN;
  if (!Number.isSafeInteger(seq) || seq > head) {
    throw invalidInput("after isn't a cursor from this workspace's change feed");
  }
  return seq;
}

export async function readChanges(
  prisma: PrismaClient,
  workspaceId: string,
  { after, first, ...filter }: FeedFilter & { after?: string | null; first?: number | null },
): Promise<FeedPage> {
  const limit = first ?? DEFAULT_PAGE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw invalidInput(`first must be between 1 and ${MAX_PAGE}`);
  }
  // Read the head first: every event up to it has committed, so reading up to
  // it can't skip one that commits later.
  const head =
    (
      await prisma.changeFeedHead.findUnique({
        where: { workspaceId },
        select: { seq: true },
      })
    )?.seq ?? 0;
  const empty = { events: [], cursor: String(head), hasMore: false, missedEvents: false };
  if (after == null) return empty;
  const from = parseCursor(after, head);
  if (from === head) return empty;

  const subjects = [
    filter.taskIds?.length && { taskId: { in: filter.taskIds } },
    filter.projectIds?.length && { projectId: { in: filter.projectIds } },
    filter.decisionIds?.length && { decisionId: { in: filter.decisionIds } },
  ].filter((clause) => !!clause);
  const events = await prisma.changeEvent.findMany({
    where: {
      workspaceId,
      seq: { gt: from, lte: head },
      ...(filter.events?.length && { eventType: { in: filter.events } }),
      ...(subjects.length > 0 && { OR: subjects }),
    },
    orderBy: { seq: 'asc' },
    take: limit + 1,
  });
  const hasMore = events.length > limit;
  if (hasMore) events.length = limit;

  // After the events, so a prune between the two reads shows as missed events
  // rather than passing unseen. Pruning deletes the oldest first, so what is
  // kept always runs without a gap up to the head.
  const oldest = await prisma.changeEvent.findFirst({
    where: { workspaceId },
    orderBy: { seq: 'asc' },
    select: { seq: true },
  });
  return {
    events,
    // Without more, every event up to the head was read, matched or not, so
    // the next call starts there instead of scanning them again.
    cursor: String(hasMore ? events[events.length - 1].seq : head),
    hasMore,
    missedEvents: !oldest || oldest.seq > from + 1,
  };
}

/**
 * Deletes events older than a week. Each workspace loses a run from its
 * oldest event, up to the newest old one, so the events it keeps never have a
 * gap and readChanges can tell when a cursor fell behind them.
 */
export async function pruneChangeEvents(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<number> {
  const old = await prisma.changeEvent.groupBy({
    by: ['workspaceId'],
    where: { createdAt: { lt: new Date(now.getTime() - RETENTION_MS) } },
    _max: { seq: true },
  });
  let deleted = 0;
  for (const { workspaceId, _max } of old) {
    if (_max.seq === null) continue;
    const { count } = await prisma.changeEvent.deleteMany({
      where: { workspaceId, seq: { lte: _max.seq } },
    });
    deleted += count;
  }
  return deleted;
}
