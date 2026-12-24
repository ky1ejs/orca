import { GraphQLError } from 'graphql';
import type { Prisma, Task } from '../__generated__/prisma/client.js';
import type { TaskResolvers } from '../__generated__/graphql.js';
import { writeChanges, type EmitChange } from '../changes.js';
import type { ServerContext } from '../context.js';
import { recordAuditEvent } from '../audit/record-event.js';

/**
 * Sub-tasks are stored as `Task.parentId`, not as a `TaskRelationship` type.
 * A column lets the database hold the rules a tree needs: one parent per task,
 * children found through an index, and the parent's row going away (a hard
 * delete) leaves its children as top-level tasks. A relationship row could not
 * stop a second parent being added.
 */

type Actor = { actorType: 'USER' | 'SYSTEM'; actorId?: string };

function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

/**
 * Locks the workspace row until the transaction ends. Every change to a task's
 * parent takes this lock first, so two concurrent moves can't each pass the
 * cycle check and together form a cycle, and a parent can't be archived while
 * a task is being moved under it.
 */
export async function lockWorkspaceForParentChange(
  tx: Prisma.TransactionClient,
  workspaceId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
}

/**
 * Checks that `parentId` can be the parent of a task in `workspaceId`, and
 * returns the parent. When `taskId` is given (moving an existing task), also
 * refuses the task itself and any of its sub-tasks, which would form a cycle.
 * Call it under lockWorkspaceForParentChange.
 */
export async function validateParent(
  tx: Prisma.TransactionClient,
  parentId: string,
  workspaceId: string,
  taskId?: string,
): Promise<Task> {
  if (taskId && parentId === taskId) {
    throw badInput('A task cannot be its own parent');
  }
  const parent = await tx.task.findUnique({ where: { id: parentId } });
  if (!parent || parent.workspaceId !== workspaceId) {
    throw badInput('Parent task not found in this workspace');
  }
  if (parent.archivedAt) {
    throw badInput('Parent task is archived');
  }
  if (taskId && parent.parentId) {
    // Walks up from the parent in one query. UNION drops repeated rows, so a
    // chain that already loops still ends.
    const loop = await tx.$queryRaw<unknown[]>`
      WITH RECURSIVE ancestors AS (
        SELECT "id", "parentId" FROM "Task" WHERE "id" = ${parent.parentId}
        UNION
        SELECT t."id", t."parentId" FROM "Task" t JOIN ancestors a ON t."id" = a."parentId"
      )
      SELECT 1 FROM ancestors WHERE "id" = ${taskId} LIMIT 1`;
    if (loop.length > 0) {
      throw badInput('A task cannot be moved under one of its own sub-tasks');
    }
  }
  return parent;
}

/**
 * Applies `data` to a task and moves it under `newParentId` (null: top-level),
 * inside the caller's transaction, under the workspace lock. `moved` is false
 * when the task was already there.
 */
export async function updateTaskParent(
  tx: Prisma.TransactionClient,
  task: Task,
  newParentId: string | null,
  data: Prisma.TaskUncheckedUpdateInput,
): Promise<{ task: Task; moved: boolean; oldParent: Task | null; newParent: Task | null }> {
  await lockWorkspaceForParentChange(tx, task.workspaceId);
  const newParent = newParentId
    ? await validateParent(tx, newParentId, task.workspaceId, task.id)
    : null;
  // Read the task again under the lock: another move or an archive may
  // have landed since the caller read it.
  const { parent: oldParent, archivedAt } = await tx.task.findUniqueOrThrow({
    where: { id: task.id },
    select: { parent: true, archivedAt: true },
  });
  // subTasks hides archived tasks, so the move would look like it did nothing.
  if (archivedAt) throw badInput('An archived task cannot be moved');
  const updated = await tx.task.update({
    where: { id: task.id },
    data: { ...data, parentId: newParent?.id ?? null },
  });
  const moved = (oldParent?.id ?? null) !== (newParent?.id ?? null);
  return { task: updated, moved, oldParent, newParent };
}

/** The audit change for the moved task itself. */
export function parentAuditChange(oldParent: Task | null, newParent: Task | null) {
  return {
    field: 'parent',
    oldValue: oldParent?.displayId ?? null,
    newValue: newParent?.displayId ?? null,
  };
}

/**
 * Announces a move on the task's old and new parents, inside the move's
 * writeChanges, so clients refresh their sub-task lists.
 */
export function emitMoveOnParents(
  emit: EmitChange,
  move: { oldParent: Task | null; newParent: Task | null },
): void {
  if (move.oldParent) emit('taskChanged', move.oldParent);
  if (move.newParent) emit('taskChanged', move.newParent);
}

/**
 * Records a move on the task's old and new parents. The task's own change
 * goes in the caller's audit event (see parentAuditChange).
 */
export function recordMoveOnParents(
  prisma: ServerContext['prisma'],
  move: { task: Task; oldParent: Task | null; newParent: Task | null },
  actor: Actor,
): void {
  const { task, oldParent, newParent } = move;
  const base = { entityType: 'TASK' as const, action: 'UPDATED' as const, ...actor };
  if (oldParent) {
    recordAuditEvent(prisma, {
      ...base,
      entityId: oldParent.id,
      workspaceId: oldParent.workspaceId,
      changes: [{ field: 'subTaskRemoved', oldValue: task.displayId, newValue: null }],
    });
  }
  if (newParent) {
    recordAuditEvent(prisma, {
      ...base,
      entityId: newParent.id,
      workspaceId: newParent.workspaceId,
      changes: [{ field: 'subTaskAdded', oldValue: null, newValue: task.displayId }],
    });
  }
}

/**
 * Archives a task and makes its sub-tasks top-level, in one transaction under
 * the workspace lock, and announces the task, its parent (whose sub-task list
 * loses it) and the detached sub-tasks. Returns the archived task, its parent
 * and the detached sub-tasks.
 */
export function archiveTaskDetachingSubTasks(
  context: Pick<ServerContext, 'prisma' | 'pubsub'>,
  task: Task,
): Promise<{ task: Task; parent: Task | null; detached: Task[] }> {
  return writeChanges(context, async (tx, emit) => {
    await lockWorkspaceForParentChange(tx, task.workspaceId);
    const { parent } = await tx.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { parent: true },
    });
    const archived = await tx.task.update({
      where: { id: task.id },
      data: { archivedAt: new Date() },
    });
    const detached = await tx.task.updateManyAndReturn({
      where: { parentId: task.id },
      data: { parentId: null },
    });
    emit('taskChanged', archived);
    emitMoveOnParents(emit, { oldParent: parent, newParent: null });
    for (const child of detached) emit('taskChanged', child);
    return { task: archived, parent, detached };
  });
}

/** Audits the sub-tasks that archiveTaskDetachingSubTasks detached. */
export function recordSubTasksDetached(
  prisma: ServerContext['prisma'],
  parent: Task,
  detached: Task[],
  actor: Actor,
): void {
  const base = { entityType: 'TASK' as const, action: 'UPDATED' as const, ...actor };
  for (const child of detached) {
    recordAuditEvent(prisma, {
      ...base,
      entityId: child.id,
      workspaceId: child.workspaceId,
      changes: [parentAuditChange(parent, null)],
    });
    recordAuditEvent(prisma, {
      ...base,
      entityId: parent.id,
      workspaceId: parent.workspaceId,
      changes: [{ field: 'subTaskRemoved', oldValue: child.displayId, newValue: null }],
    });
  }
}

export const subTaskFieldResolvers = {
  parent: async (parent, _args, context) => {
    if (!parent.parentId) return null;
    const task = await context.loaders.taskById.load(parent.parentId);
    // archiveTask detaches sub-tasks in the same transaction, so this only
    // guards against rows changed outside the API.
    return task && !task.archivedAt ? task : null;
  },
  subTasks: (parent, _args, context) => context.loaders.subTasksByParentId.load(parent.id),
} satisfies Pick<TaskResolvers, 'parent' | 'subTasks'>;
