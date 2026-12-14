import type { PrismaClient } from '../__generated__/prisma/client.js';

/**
 * Marks tasks as changed for a change kept outside the task row, such as a pull
 * request linked or unlinked, so readers that ask for tasks updated since their
 * last read see it.
 */
export async function touchTasks(
  prisma: PrismaClient,
  taskIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(taskIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  await prisma.task.updateMany({ where: { id: { in: ids } }, data: { updatedAt: new Date() } });
}
