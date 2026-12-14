import type { PrismaClient } from '../__generated__/prisma/client.js';

/**
 * Records that a pull request was linked to or unlinked from these tasks, so
 * readers that ask for tasks changed since their last read see it. It sets
 * `pullRequestsChangedAt` and leaves `updatedAt` alone, since Prisma would move
 * `updatedAt` on any update and a PR link shouldn't trip an `ifUpdatedAt` guard.
 */
export async function markPullRequestsChanged(
  prisma: PrismaClient,
  taskIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(taskIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  await prisma.$executeRaw`UPDATE "Task" SET "pullRequestsChangedAt" = now() WHERE "id" = ANY(${ids})`;
}
