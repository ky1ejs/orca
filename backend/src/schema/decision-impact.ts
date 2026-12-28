import { Prisma, type PrismaClient } from '../__generated__/prisma/client.js';

// The caller supplies a decisions CTE with id and workspaceId. UNION counts
// each task once per decision, even when it is also linked through a project.
export const activeDecisionTargets = Prisma.sql`
      SELECT d.id AS decision_id, t.id AS task_id
      FROM decisions d
      JOIN "_DecisionBlockedTasks" link ON link."A" = d.id
      JOIN "Task" t ON t.id = link."B" AND t."workspaceId" = d."workspaceId"
      WHERE t."archivedAt" IS NULL AND t.status NOT IN ('DONE', 'CANCELLED')
      UNION
      SELECT d.id, t.id
      FROM decisions d
      JOIN "_DecisionBlockedProjects" link ON link."A" = d.id
      JOIN "Project" p ON p.id = link."B" AND p."workspaceId" = d."workspaceId"
      JOIN "Task" t ON t."projectId" = p.id AND t."workspaceId" = d."workspaceId"
      WHERE p."archivedAt" IS NULL
        AND t."archivedAt" IS NULL AND t.status NOT IN ('DONE', 'CANCELLED')
`;

export const QUICK_ANSWER_TASK_LIMIT = 5;

export async function readActiveDecisionImpact(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  ids: readonly string[],
): Promise<Map<string, number>> {
  const counts = await prisma.$queryRaw<{ id: string; count: number }[]>`
    WITH decisions AS (
      SELECT id, "workspaceId" FROM "Decision" WHERE id IN (${Prisma.join([...new Set(ids)])})
    ),
    targets AS (${activeDecisionTargets})
    SELECT decision_id AS id, count(*)::int AS count FROM targets GROUP BY decision_id
  `;
  return new Map(counts.map(({ id, count }) => [id, count]));
}
