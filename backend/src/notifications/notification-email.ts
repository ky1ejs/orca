import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '../__generated__/prisma/client.js';
import type { ServerContext } from '../context.js';
import { httpOrigin } from '../http-origin.js';
import { decisionDisplayId } from '../schema/decision-display-id.js';
import { getMailer, type Mailer } from './mailer.js';

/**
 * Notification emails. When a task is assigned to someone or a decision is put
 * to them, Orca queues a row and a sender on a timer emails it. A user's rows
 * wait until none has arrived for BATCH_QUIET_MS, or the oldest has waited
 * BATCH_MAX_WAIT_MS, so a burst, such as an agent raising several decisions in
 * a row, arrives as one email.
 */

const BATCH_QUIET_MS = 2 * 60 * 1000;
const BATCH_MAX_WAIT_MS = 10 * 60 * 1000;
/** Failed sends of a row before the sender gives up on it. */
const MAX_SEND_ATTEMPTS = 5;
/** Wait before the first retry; each later retry waits twice as long. */
const RETRY_BASE_MS = 60 * 1000;
/** Processed rows are kept this long, then deleted. */
const KEEP_PROCESSED_MS = 7 * 24 * 60 * 60 * 1000;
/** Lets only one machine take rows at a time when several run. Any fixed number works. */
const SENDER_LOCK_KEY = 717_243_901;

type QueueContext = Pick<ServerContext, 'prisma' | 'userId' | 'viaAgent'>;

/**
 * Queues an email to a user about one task or decision. A person acting in
 * the app on their own task or decision gets none; an agent signed in as them
 * does send one, because the person didn't see it happen. Best effort: a
 * failure here never fails the mutation.
 */
async function queueEmail(
  context: QueueContext,
  userId: string,
  subject: { taskId: string } | { decisionId: string },
): Promise<void> {
  if (!getMailer()) return;
  if (userId === context.userId && !context.viaAgent) return;
  try {
    await context.prisma.notificationEmail.create({ data: { userId, ...subject } });
  } catch (error) {
    console.error('notifications: failed to queue an email', { ...subject, error });
  }
}

/** Queues an email to a task's new assignee. */
export function queueAssignmentEmail(context: QueueContext, taskId: string, assigneeId: string) {
  return queueEmail(context, assigneeId, { taskId });
}

/** Queues an email to the person a decision is put to, when it is filed, handed to them or reopened. */
export function queueDecisionEmail(context: QueueContext, decisionId: string, deciderId: string) {
  return queueEmail(context, deciderId, { decisionId });
}

interface EmailTask {
  displayId: string;
  workspaceSlug: string;
  title: string;
  workspaceName: string;
  projectName: string | null;
}

interface EmailDecision {
  displayId: string;
  workspaceSlug: string;
  question: string;
  workspaceName: string;
  askedBy: string;
  blockedTasks: { displayId: string; title: string }[];
  blockedProjects: { name: string }[];
}

/** Collapses whitespace and strips control characters, so a title stays on one line. */
function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\s]+/gu, ' ').trim();
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * The web app's page for a task or decision. Matches `toPath` in
 * `web/src/renderer/navigation/routes.ts`, such as `/orca/decisions/ORCA-D3`.
 */
function pageUrl(
  origin: string,
  item: { workspaceSlug: string; displayId: string },
  section: 'tasks' | 'decisions',
): string {
  const enc = encodeURIComponent;
  return `${origin}/${enc(item.workspaceSlug)}/${section}/${enc(item.displayId)}`;
}

export function buildNotificationEmail(
  { decisions, tasks }: { decisions: EmailDecision[]; tasks: EmailTask[] },
  appUrl: string | null,
): { subject: string; text: string } {
  const [onlyDecision] = decisions;
  const [onlyTask] = tasks;
  let subject: string;
  if (decisions.length === 1 && tasks.length === 0 && onlyDecision) {
    subject = `Decision for you: ${onlyDecision.displayId} ${oneLine(onlyDecision.question)}`;
  } else if (tasks.length === 1 && decisions.length === 0 && onlyTask) {
    subject = `Assigned to you: ${onlyTask.displayId} ${oneLine(onlyTask.title)}`;
  } else {
    const parts = [];
    if (decisions.length) parts.push(count(decisions.length, 'decision'));
    if (tasks.length) parts.push(count(tasks.length, 'task'));
    subject = `${parts.join(' and ')} waiting on you in Orca`;
  }

  const origin = httpOrigin(appUrl);
  const lines: string[] = [];
  if (decisions.length) {
    lines.push(
      decisions.length === 1
        ? 'This decision waits on your answer in Orca:'
        : 'These decisions wait on your answer in Orca:',
      '',
    );
    for (const decision of decisions) {
      lines.push(`${decision.displayId}  ${oneLine(decision.question)}`);
      lines.push(`${oneLine(decision.workspaceName)}, asked by ${oneLine(decision.askedBy)}`);
      for (const task of decision.blockedTasks) {
        lines.push(`Waiting task: ${task.displayId} ${oneLine(task.title)}`);
      }
      for (const project of decision.blockedProjects) {
        lines.push(`Waiting project: ${oneLine(project.name)}`);
      }
      if (origin) lines.push(pageUrl(origin, decision, 'decisions'));
      lines.push('');
    }
  }
  if (tasks.length) {
    lines.push(
      tasks.length === 1
        ? 'This task was assigned to you in Orca:'
        : 'These tasks were assigned to you in Orca:',
      '',
    );
    for (const task of tasks) {
      lines.push(`${task.displayId}  ${oneLine(task.title)}`);
      lines.push(
        task.projectName
          ? `${oneLine(task.workspaceName)} / ${oneLine(task.projectName)}`
          : oneLine(task.workspaceName),
      );
      if (origin) lines.push(pageUrl(origin, task, 'tasks'));
      lines.push('');
    }
  }
  lines.push(
    'You get this email when someone else, or an agent signed in as you, assigns you a task or puts a decision to you.',
    "Turn these emails off in Orca's settings, under Notifications.",
  );
  return { subject: subject.slice(0, 150), text: lines.join('\n') };
}

/** One user's email, ready to send, and the rows it covers. */
interface Batch {
  to: string;
  rowIds: string[];
  /** The most failed sends among the rows, which sets the next retry's wait. */
  attempts: number;
  decisions: EmailDecision[];
  tasks: EmailTask[];
}

function workspaceSelect(userIds: string[]) {
  return {
    select: {
      name: true,
      slug: true,
      deletedAt: true,
      memberships: { where: { userId: { in: userIds } }, select: { userId: true } },
    },
  } as const;
}

function pendingRowsQuery(userIds: string[], now: Date) {
  return {
    where: { userId: { in: userIds }, ...readyToSend(now) },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      attempts: true,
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
          workspace: workspaceSelect(userIds),
        },
      },
      decision: {
        select: {
          id: true,
          number: true,
          question: true,
          deciderId: true,
          status: true,
          askerName: true,
          createdBy: { select: { name: true } },
          blockedTasks: {
            where: { archivedAt: null },
            select: { displayId: true, title: true },
            orderBy: { sequenceNumber: 'asc' },
          },
          blockedProjects: {
            where: { archivedAt: null },
            select: { name: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          },
          workspace: workspaceSelect(userIds),
        },
      },
    },
  } satisfies Prisma.NotificationEmailFindManyArgs;
}

type PendingRow = Prisma.NotificationEmailGetPayload<ReturnType<typeof pendingRowsQuery>>;

/** Rows not yet processed and not waiting out a retry delay. */
function readyToSend(now: Date) {
  return {
    processedAt: null,
    OR: [{ retryAfter: null }, { retryAfter: { lte: now } }],
  } satisfies Prisma.NotificationEmailWhereInput;
}

type Workspace = { deletedAt: Date | null; memberships: Array<{ userId: string }> };

function stillMember(workspace: Workspace, userId: string): boolean {
  return !workspace.deletedAt && workspace.memberships.some((m) => m.userId === userId);
}

/** A task row is still worth an email while the task is assigned to that user and still open. */
function taskStillWaits(userId: string, task: NonNullable<PendingRow['task']>): boolean {
  return (
    task.assigneeId === userId &&
    !task.archivedAt &&
    task.status !== 'DONE' &&
    task.status !== 'CANCELLED' &&
    stillMember(task.workspace, userId)
  );
}

/** A decision row is still worth an email while the decision is open and still that user's to answer. */
function decisionStillWaits(
  userId: string,
  decision: NonNullable<PendingRow['decision']>,
): boolean {
  return (
    decision.deciderId === userId &&
    decision.status === 'OPEN' &&
    stillMember(decision.workspace, userId)
  );
}

/**
 * Takes the pending rows of every user whose batch is due, marks them
 * processed, and returns the emails to send. A short transaction holding an
 * advisory lock keeps two machines from taking the same rows; the emails are
 * sent after it commits, so a slow send never holds a connection.
 */
async function takeDueBatches(prisma: PrismaClient, now: Date): Promise<Batch[]> {
  const quietSince = new Date(now.getTime() - BATCH_QUIET_MS);
  const waitingSince = new Date(now.getTime() - BATCH_MAX_WAIT_MS);
  return prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${SENDER_LOCK_KEY}) AS locked`;
    if (!lock?.locked) return [];

    const due = await tx.notificationEmail.groupBy({
      by: ['userId'],
      where: readyToSend(now),
      having: {
        OR: [
          { createdAt: { _max: { lte: quietSince } } },
          { createdAt: { _min: { lte: waitingSince } } },
        ],
      },
    });
    if (due.length === 0) return [];

    const rows = await tx.notificationEmail.findMany(
      pendingRowsQuery(
        due.map((d) => d.userId),
        now,
      ),
    );
    await tx.notificationEmail.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { processedAt: now },
    });

    const batches = new Map<string, Batch & { seen: Set<string> }>();
    for (const row of rows) {
      let batch = batches.get(row.userId);
      if (!batch) {
        batch = {
          to: row.user.email,
          rowIds: [],
          attempts: 0,
          decisions: [],
          tasks: [],
          seen: new Set(),
        };
        batches.set(row.userId, batch);
      }
      batch.rowIds.push(row.id);
      batch.attempts = Math.max(batch.attempts, row.attempts);
      if (!row.user.notifyByEmail) continue;
      const { task, decision } = row;
      if (task && !batch.seen.has(task.id) && taskStillWaits(row.userId, task)) {
        batch.seen.add(task.id);
        batch.tasks.push({
          displayId: task.displayId,
          title: task.title,
          workspaceName: task.workspace.name,
          workspaceSlug: task.workspace.slug,
          projectName: task.project?.name ?? null,
        });
      }
      if (decision && !batch.seen.has(decision.id) && decisionStillWaits(row.userId, decision)) {
        batch.seen.add(decision.id);
        batch.decisions.push({
          displayId: decisionDisplayId(decision.workspace.slug, decision.number),
          question: decision.question,
          workspaceName: decision.workspace.name,
          workspaceSlug: decision.workspace.slug,
          // An agent or bot asker has a name; a person asker is the account that filed it.
          askedBy: decision.askerName ?? decision.createdBy.name,
          blockedTasks: decision.blockedTasks,
          blockedProjects: decision.blockedProjects,
        });
      }
    }
    return [...batches.values()].filter((b) => b.tasks.length + b.decisions.length > 0);
  });
}

/**
 * The same rows and the same email give the same key, so when a send that
 * Resend had in fact accepted times out and is retried, Resend drops the
 * copy. If the email has changed by the retry, it goes out again.
 */
function idempotencyKey(rowIds: string[], email: { to: string; subject: string; text: string }) {
  const hash = createHash('sha256');
  for (const part of [...[...rowIds].sort(), email.to, email.subject, email.text]) {
    hash.update(part).update('\0');
  }
  return `orca-notification-${hash.digest('hex')}`;
}

/**
 * Puts rows back after a failed send, to be tried again after a delay that
 * doubles with each failure, except rows that have used up their tries.
 */
async function releaseAfterFailedSend(prisma: PrismaClient, batch: Batch, now: Date) {
  const retryAfter = new Date(now.getTime() + RETRY_BASE_MS * 2 ** batch.attempts);
  await prisma.notificationEmail.updateMany({
    where: { id: { in: batch.rowIds } },
    data: { processedAt: null, retryAfter, attempts: { increment: 1 } },
  });
  await prisma.notificationEmail.updateMany({
    where: { id: { in: batch.rowIds }, attempts: { gte: MAX_SEND_ATTEMPTS } },
    data: { processedAt: now },
  });
}

/**
 * Sends one email per user whose batch is due. Rows for tasks or decisions
 * that no longer wait on the user are marked processed without an email. If the
 * process stops during a round, the emails that round hadn't sent yet are lost
 * rather than sent twice; a retried send carries the first try's idempotency
 * key. Returns the number of emails sent.
 */
export async function sendDueNotificationEmails(
  prisma: PrismaClient,
  mailer: Mailer,
  options: { now?: Date; appUrl?: string | null } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  let sent = 0;
  for (const batch of await takeDueBatches(prisma, now)) {
    try {
      const email = { to: batch.to, ...buildNotificationEmail(batch, options.appUrl ?? null) };
      await mailer.send({ ...email, idempotencyKey: idempotencyKey(batch.rowIds, email) });
      sent += 1;
    } catch (error) {
      console.error('notifications: failed to send an email', error);
      // A failure here must not stop the round: the other users' rows are taken too.
      await releaseAfterFailedSend(prisma, batch, now).catch((releaseError) =>
        console.error('notifications: failed to put emails back', releaseError),
      );
    }
  }
  return sent;
}

/** Deletes rows processed more than KEEP_PROCESSED_MS ago. Returns how many. */
export async function pruneNotificationEmails(prisma: PrismaClient, now = new Date()) {
  const { count } = await prisma.notificationEmail.deleteMany({
    where: { processedAt: { lt: new Date(now.getTime() - KEEP_PROCESSED_MS) } },
  });
  return count;
}
