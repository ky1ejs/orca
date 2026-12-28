import DataLoader from 'dataloader';
import { Prisma, type PrismaClient } from './__generated__/prisma/client.js';

import { activeDecisionTargets } from './schema/decision-impact.js';

function byId<T extends { id: string }>(
  fetch: (ids: readonly string[]) => Promise<T[]>,
): DataLoader<string, T | null> {
  return new DataLoader(async (ids) => {
    const rows = await fetch(ids);
    const map = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => map.get(id) ?? null);
  });
}

function groupBy<T>(rows: T[], key: (row: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    const list = map.get(k) ?? [];
    list.push(row);
    map.set(k, list);
  }
  return map;
}

interface AnswerKey {
  decisionId: string;
  answeredAt: Date;
}

function answerKey({ decisionId, answeredAt }: AnswerKey) {
  return decisionId + ':' + answeredAt.getTime();
}

export function createLoaders(prisma: PrismaClient) {
  return {
    userById: byId((ids) => prisma.user.findMany({ where: { id: { in: [...ids] } } })),
    projectById: byId((ids) => prisma.project.findMany({ where: { id: { in: [...ids] } } })),
    initiativeById: byId((ids) => prisma.initiative.findMany({ where: { id: { in: [...ids] } } })),
    workspaceById: byId((ids) => prisma.workspace.findMany({ where: { id: { in: [...ids] } } })),
    // A subscription reuses its loaders across events. Batch each read without caching past results.
    isBlockedByTaskId: new DataLoader(
      async (ids: readonly string[]) => {
        const blocked = await prisma.task.findMany({
          where: {
            id: { in: [...ids] },
            archivedAt: null,
            status: { notIn: ['DONE', 'CANCELLED'] },
            OR: [
              {
                targetRelationships: {
                  some: {
                    type: 'BLOCKS',
                    sourceTask: { archivedAt: null, status: { notIn: ['DONE', 'CANCELLED'] } },
                  },
                },
              },
              { blockingDecisions: { some: { status: 'OPEN' } } },
            ],
          },
          select: { id: true },
        });
        const blockedIds = new Set(blocked.map((task) => task.id));
        return ids.map((id) => blockedIds.has(id));
      },
      { cache: false },
    ),

    // Keep decision links current across subscription events and cap the size of each IN query.
    blockingDecisionsByTaskId: new DataLoader(
      async (ids: readonly string[]) => {
        const rows = await prisma.task.findMany({
          where: { id: { in: [...ids] } },
          select: {
            id: true,
            blockingDecisions: { orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] },
          },
        });
        const byTask = new Map(rows.map((row) => [row.id, row.blockingDecisions]));
        return ids.map((id) => byTask.get(id) ?? []);
      },
      { cache: false, maxBatchSize: 500 },
    ),
    blockingDecisionsByProjectId: new DataLoader(
      async (ids: readonly string[]) => {
        const rows = await prisma.project.findMany({
          where: { id: { in: [...ids] } },
          select: {
            id: true,
            blockingDecisions: {
              orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
            },
          },
        });
        const byProject = new Map(rows.map((row) => [row.id, row.blockingDecisions]));
        return ids.map((id) => byProject.get(id) ?? []);
      },
      { cache: false, maxBatchSize: 500 },
    ),

    activeBlockedTaskCountByDecisionId: new DataLoader(
      async (ids: readonly string[]) => {
        const counts = await prisma.$queryRaw<{ id: string; count: number }[]>`
          WITH decisions AS (
            SELECT id, "workspaceId" FROM "Decision" WHERE id IN (${Prisma.join([...new Set(ids)])})
          ),
          targets AS (${activeDecisionTargets})
          SELECT decision_id AS id, count(*)::int AS count FROM targets GROUP BY decision_id
        `;
        const byId = new Map(counts.map(({ id, count }) => [id, count]));
        return ids.map((id) => byId.get(id) ?? 0);
      },
      // Subscriptions reuse loaders across events.
      { cache: false, maxBatchSize: 500 },
    ),

    taskById: byId((ids) => prisma.task.findMany({ where: { id: { in: [...ids] } } })),

    subTasksByParentId: new DataLoader(async (parentIds: readonly string[]) => {
      const tasks = await prisma.task.findMany({
        where: { parentId: { in: [...parentIds] }, archivedAt: null },
        orderBy: { sequenceNumber: 'asc' },
      });
      const grouped = groupBy(tasks, (t) => t.parentId);
      return parentIds.map((id) => grouped.get(id) ?? []);
    }),

    labelsByTaskId: new DataLoader(async (taskIds: readonly string[]) => {
      const tasks = await prisma.task.findMany({
        where: { id: { in: [...taskIds] } },
        include: { labels: true },
      });
      const map = new Map(tasks.map((t) => [t.id, t.labels]));
      return taskIds.map((id) => map.get(id) ?? []);
    }),

    // Subscription loaders span many events. Batch each selection without
    // holding on to every answer ever viewed on that connection.
    imagesByAnswer: new DataLoader(
      async (keys: readonly AnswerKey[]) => {
        const byDecision = groupBy([...keys], (key) => key.decisionId);
        const rows = await prisma.messageImage.findMany({
          where: {
            OR: Array.from(byDecision, ([decisionId, answers]) => ({
              decisionId,
              answeredAt: { in: answers.map((answer) => answer.answeredAt) },
            })),
          },
          orderBy: { filename: 'asc' },
        });
        const grouped = groupBy(rows, ({ decisionId, answeredAt }) =>
          decisionId && answeredAt ? answerKey({ decisionId, answeredAt }) : null,
        );
        return keys.map((key) => grouped.get(answerKey(key)) ?? []);
      },
      { cache: false },
    ),
    imagesByComment: new DataLoader(async (ids: readonly string[]) => {
      const rows = await prisma.messageImage.findMany({
        where: { commentId: { in: [...ids] } },
        orderBy: { filename: 'asc' },
      });
      const grouped = groupBy(rows, (row) => row.commentId);
      return ids.map((id) => grouped.get(id) ?? []);
    }),
    attachmentsByProjectId: new DataLoader(async (projectIds: readonly string[]) => {
      const attachments = await prisma.projectAttachment.findMany({
        where: { projectId: { in: [...projectIds] } },
        orderBy: { createdAt: 'asc' },
      });
      const grouped = groupBy(attachments, (a) => a.projectId);
      return projectIds.map((id) => grouped.get(id) ?? []);
    }),

    attachmentsByTaskId: new DataLoader(async (taskIds: readonly string[]) => {
      const attachments = await prisma.taskAttachment.findMany({
        where: { taskId: { in: [...taskIds] } },
        orderBy: { createdAt: 'asc' },
      });
      const grouped = groupBy(attachments, (a) => a.taskId);
      return taskIds.map((id) => grouped.get(id) ?? []);
    }),

    pullRequestsByTaskId: new DataLoader(async (taskIds: readonly string[]) => {
      const prs = await prisma.pullRequest.findMany({
        where: { taskId: { in: [...taskIds] } },
        orderBy: { createdAt: 'desc' },
      });
      const grouped = groupBy(prs, (pr) => pr.taskId);
      return taskIds.map((id) => grouped.get(id) ?? []);
    }),

    tasksByProjectId: new DataLoader(async (projectIds: readonly string[]) => {
      const tasks = await prisma.task.findMany({
        where: { projectId: { in: [...projectIds] }, archivedAt: null },
      });
      const grouped = groupBy(tasks, (t) => t.projectId);
      return projectIds.map((id) => grouped.get(id) ?? []);
    }),

    projectsByInitiativeId: new DataLoader(async (initiativeIds: readonly string[]) => {
      const projects = await prisma.project.findMany({
        where: { initiativeId: { in: [...initiativeIds] }, archivedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      const grouped = groupBy(projects, (p) => p.initiativeId);
      return initiativeIds.map((id) => grouped.get(id) ?? []);
    }),
  };
}

export type Loaders = ReturnType<typeof createLoaders>;
