import type { Prisma, PrismaClient } from '@prisma/client';
import type { ServerContext } from '../context.js';
import { getMailer, type Mailer } from './mailer.js';

/**
 * Assignment emails. When a task is assigned to someone, Orca queues a row and
 * a sender on a timer emails it. A user's rows wait until the oldest is
 * BATCH_DELAY_MS old, so a burst of assignments, such as an agent raising
 * several decisions at once, arrives as one email.
 */

const BATCH_DELAY_MS = 2 * 60 * 1000;
/** Failed sends of a row before the sender gives up on it. */
const MAX_SEND_ATTEMPTS = 5;
/** Lets only one machine take rows at a time when several run. Any fixed number works. */
const SENDER_LOCK_KEY = 717_243_901;

/**
 * Queues an email for an assignment. A person assigning themselves in the app
 * gets none; an agent signed in as them does send one, because the person
 * didn't see it happen. Best effort: a failure here never fails the mutation.
 */
export async function queueAssignmentEmail(
  context: Pick<ServerContext, 'prisma' | 'userId' | 'viaAgent'>,
  taskId: string,
  assigneeId: string,
): Promise<void> {
  if (!getMailer()) return;
  if (assigneeId === context.userId && !context.viaAgent) return;
  try {
    await context.prisma.taskAssignmentNotification.create({
      data: { userId: assigneeId, taskId },
    });
  } catch (error) {
    console.error('notifications: failed to queue an assignment email', { taskId, error });
  }
}

interface EmailTask {
  displayId: string;
  title: string;
  workspaceName: string;
  projectName: string | null;
}

/** Collapses whitespace and strips control characters, so a title stays on one line. */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
}

export function buildAssignmentEmail(
  tasks: EmailTask[],
  appUrl: string | null,
): { subject: string; text: string } {
  const first = tasks[0];
  const subject =
    tasks.length === 1 && first
      ? `Assigned to you: ${first.displayId} ${oneLine(first.title)}`.slice(0, 150)
      : `${tasks.length} tasks assigned to you in Orca`;

  const lines = [
    tasks.length === 1
      ? 'This task was assigned to you in Orca:'
      : 'These tasks were assigned to you in Orca:',
    '',
  ];
  for (const task of tasks) {
    lines.push(`${task.displayId}  ${oneLine(task.title)}`);
    lines.push(
      task.projectName
        ? `${oneLine(task.workspaceName)} / ${oneLine(task.projectName)}`
        : oneLine(task.workspaceName),
    );
    lines.push('');
  }
  if (appUrl) lines.push(`Open Orca: ${appUrl}`, '');
  lines.push(
    'You get this email when someone else, or an agent signed in as you, assigns you a task.',
    "Turn these emails off in Orca's settings, under Notifications.",
  );
  return { subject, text: lines.join('\n') };
}

/** One user's email, ready to send, and the rows it covers. */
interface Batch {
  to: string;
  rowIds: string[];
  tasks: EmailTask[];
}

function pendingRowsQuery(userIds: string[]) {
  return {
    where: { userId: { in: userIds }, processedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      user: { select: { email: true, notifyByEmail: true } },
      task: {
        select: {
          id: true,
          displayId: true,
          title: true,
          assigneeId: true,
          status: true,
          archivedAt: true,
          project: { select: { name: true } },
          workspace: {
            select: {
              name: true,
              deletedAt: true,
              memberships: { where: { userId: { in: userIds } }, select: { userId: true } },
            },
          },
        },
      },
    },
  } satisfies Prisma.TaskAssignmentNotificationFindManyArgs;
}

type PendingRow = Prisma.TaskAssignmentNotificationGetPayload<ReturnType<typeof pendingRowsQuery>>;

/** A row is still worth an email when the task still waits on that user. */
function stillWaitsOnUser({ userId, task }: PendingRow): boolean {
  return (
    task.assigneeId === userId &&
    !task.archivedAt &&
    !task.workspace.deletedAt &&
    task.status !== 'DONE' &&
    task.status !== 'CANCELLED' &&
    task.workspace.memberships.some((m) => m.userId === userId)
  );
}

/**
 * Takes the pending rows of every user whose oldest row is due, marks them
 * processed, and returns the emails to send. A short transaction holding an
 * advisory lock keeps two machines from taking the same rows; the emails are
 * sent after it commits, so a slow send never holds a connection.
 */
async function takeDueBatches(prisma: PrismaClient, now: Date): Promise<Batch[]> {
  const dueBefore = new Date(now.getTime() - BATCH_DELAY_MS);
  return prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${SENDER_LOCK_KEY}) AS locked`;
    if (!lock?.locked) return [];

    const due = await tx.taskAssignmentNotification.groupBy({
      by: ['userId'],
      where: { processedAt: null },
      having: { createdAt: { _min: { lte: dueBefore } } },
    });
    if (due.length === 0) return [];

    const rows = await tx.taskAssignmentNotification.findMany(
      pendingRowsQuery(due.map((d) => d.userId)),
    );
    await tx.taskAssignmentNotification.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { processedAt: now },
    });

    const batches = new Map<string, Batch & { taskIds: Set<string> }>();
    for (const row of rows) {
      let batch = batches.get(row.userId);
      if (!batch) {
        batch = { to: row.user.email, rowIds: [], tasks: [], taskIds: new Set() };
        batches.set(row.userId, batch);
      }
      batch.rowIds.push(row.id);
      if (!row.user.notifyByEmail || batch.taskIds.has(row.task.id) || !stillWaitsOnUser(row)) {
        continue;
      }
      batch.taskIds.add(row.task.id);
      batch.tasks.push({
        displayId: row.task.displayId,
        title: row.task.title,
        workspaceName: row.task.workspace.name,
        projectName: row.task.project?.name ?? null,
      });
    }
    return [...batches.values()].filter((b) => b.tasks.length > 0);
  });
}

/**
 * Puts rows back for the next round after a failed send, except rows that
 * have used up their tries. The batch delay has passed, so the next round
 * tries again.
 */
async function releaseAfterFailedSend(prisma: PrismaClient, rowIds: string[], now: Date) {
  await prisma.taskAssignmentNotification.updateMany({
    where: { id: { in: rowIds } },
    data: { processedAt: null, attempts: { increment: 1 } },
  });
  await prisma.taskAssignmentNotification.updateMany({
    where: { id: { in: rowIds }, attempts: { gte: MAX_SEND_ATTEMPTS } },
    data: { processedAt: now },
  });
}

/**
 * Sends one email per user whose oldest pending row is at least
 * BATCH_DELAY_MS old. Rows for tasks that no longer wait on the user are
 * marked processed without an email. If the process stops mid-send, those
 * emails are lost rather than sent twice. Returns the number of emails sent.
 */
export async function sendDueAssignmentEmails(
  prisma: PrismaClient,
  mailer: Mailer,
  options: { now?: Date; appUrl?: string | null } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  let sent = 0;
  for (const batch of await takeDueBatches(prisma, now)) {
    try {
      await mailer.send({
        to: batch.to,
        ...buildAssignmentEmail(batch.tasks, options.appUrl ?? null),
      });
      sent += 1;
    } catch (error) {
      console.error('notifications: failed to send an assignment email', error);
      await releaseAfterFailedSend(prisma, batch.rowIds, now);
    }
  }
  return sent;
}
