import { Kind, type FieldNode } from 'graphql';
import { Prisma } from '../__generated__/prisma/client.js';
import type {
  Home,
  HomeCompletion,
  HomeMovingProject,
  HomeQuietItem,
  MutationResolvers,
  QueryResolvers,
  TaskStatus,
} from '../__generated__/graphql.js';
import { requireWorkspaceAccess } from '../auth/workspace.js';
import { activeDecisionTargets } from './decision-impact.js';
import { invalidInput } from './errors.js';
import {
  signHomeCompletionCursor,
  signHomeVisit,
  verifyHomeCompletionCursor,
  verifyHomeVisit,
  type HomeCompletionCursor,
} from './home-visit.js';

const TWO_DAYS_MS = 48 * 60 * 60 * 1000;
const MAX_LIMIT = 100;

type ReadScope = {
  tx: Prisma.TransactionClient;
  workspaces: Prisma.Sql;
  limit: number;
};

type Counted<T> = T & { totalCount: number };

type HomeCount = { needsYou: { totalCount: number } };
/** @public Referenced by the Home mapper in codegen.ts. */
export type HomeParent =
  | HomeCount
  | (Omit<Home, 'needsYou' | 'decisions' | 'actions' | 'waitingTotal'> &
      Awaited<ReturnType<typeof needsYou>>);

function selectsOnlyNeedsCount(nodes: readonly FieldNode[]) {
  // Check every merged occurrence by schema field name. Fragment selections
  // use the full read so no requested field can be omitted.
  return nodes.every((node) =>
    node.selectionSet?.selections.every(
      (field) =>
        field.kind === Kind.FIELD &&
        field.name.value === 'needsYou' &&
        field.selectionSet?.selections.every(
          (child) => child.kind === Kind.FIELD && child.name.value === 'totalCount',
        ),
    ),
  );
}

function homeWorkspaces(userId: string, workspaceId: string | null | undefined) {
  return Prisma.sql`
    SELECT w.id FROM "Workspace" w
    JOIN "WorkspaceMembership" m ON m."workspaceId" = w.id
    WHERE w."deletedAt" IS NULL AND m."userId" = ${userId}
    ${workspaceId == null ? Prisma.empty : Prisma.sql`AND w.id = ${workspaceId}`}
  `;
}

function openHomeDecisions(workspaces: Prisma.Sql, userId: string) {
  return Prisma.sql`
    FROM "Decision" d
    JOIN (${workspaces}) w ON w.id = d."workspaceId"
    WHERE d."deciderId" = ${userId} AND d.status = 'OPEN'
  `;
}

function page<T>(rows: Counted<T>[]) {
  return {
    totalCount: rows[0]?.totalCount ?? 0,
    items: rows.map(({ totalCount: _totalCount, ...item }) => item),
  };
}

async function needsYou(
  { tx, workspaces, limit }: ReadScope,
  userId: string,
  includeFullQueue: boolean,
) {
  const rows = await tx.$queryRaw<
    {
      id: string;
      blockedTaskCount: number;
      rank: number;
      sectionRank: number;
      isAction: boolean;
      totalCount: number;
      sectionCount: number;
      waitingTotal: number;
    }[]
  >`
    WITH decisions AS (
      SELECT d.id, d."workspaceId", d."createdAt",
             COALESCE(d.kind IN ('DO', 'CHECK'), false) AS "isAction"
      ${openHomeDecisions(workspaces, userId)}
    ),
    targets AS (${activeDecisionTargets}),
    impacts AS (
      SELECT decision_id, count(*)::int AS blocked
      FROM targets GROUP BY decision_id
    ),
    ranked AS (
      SELECT d.id, d."isAction", COALESCE(i.blocked, 0) AS "blockedTaskCount",
             (row_number() OVER rank_order)::int AS rank,
             (row_number() OVER section_order)::int AS "sectionRank",
             count(*) OVER ()::int AS "totalCount",
             count(*) OVER (PARTITION BY d."isAction")::int AS "sectionCount"
      FROM decisions d
      LEFT JOIN impacts i ON i.decision_id = d.id
      WINDOW rank_order AS (ORDER BY i.blocked DESC NULLS LAST, d."createdAt", d.id),
             section_order AS (
               PARTITION BY d."isAction" ORDER BY i.blocked DESC NULLS LAST, d."createdAt", d.id
             )
    )
    SELECT *, (SELECT count(DISTINCT task_id)::int FROM targets) AS "waitingTotal"
    FROM ranked WHERE ${includeFullQueue} OR rank <= ${limit} OR "sectionRank" <= ${limit}
    ORDER BY rank
  `;

  const decisions = await tx.decision.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  const item = ({ id, blockedTaskCount }: (typeof rows)[number]) => {
    const decision = byId.get(id);
    if (!decision) throw new Error('A ranked Home decision is missing from its snapshot');
    return { decision, blockedTaskCount };
  };
  const section = (isAction: boolean) => {
    const items = rows.filter((row) => row.isAction === isAction && row.sectionRank <= limit);
    return { items: items.map(item), totalCount: items[0]?.sectionCount ?? 0 };
  };
  return {
    waitingTotal: rows[0]?.waitingTotal ?? 0,
    needsYou: {
      items: rows.filter((row) => includeFullQueue || row.rank <= limit).map(item),
      totalCount: rows[0]?.totalCount ?? 0,
    },
    decisions: section(false),
    actions: section(true),
  };
}

const inFlight = Prisma.sql`('IN_PROGRESS', 'IN_REVIEW')`;
const taskChange = Prisma.sql`GREATEST(t."updatedAt", t."pullRequestsChangedAt")`;

async function moving({ tx, workspaces, limit }: ReadScope, cutoff: Date) {
  const rows = await tx.$queryRaw<
    Counted<
      Omit<HomeMovingProject, 'latestTask'> & {
        taskId: string;
        displayId: string;
        title: string;
        status: TaskStatus;
        changedAt: Date;
      }
    >[]
  >`
    WITH recent AS (
      SELECT p.id AS "projectId", p."workspaceId", p.name,
             t.id AS "taskId", t."displayId", t.title, t.status, ${taskChange} AS "changedAt"
      FROM "Project" p
      JOIN (${workspaces}) w ON w.id = p."workspaceId"
      JOIN LATERAL (
        SELECT t.* FROM "Task" t
        WHERE t."projectId" = p.id AND t."workspaceId" = p."workspaceId"
          AND t."archivedAt" IS NULL AND t.status IN ${inFlight} AND ${taskChange} > ${cutoff}
        ORDER BY ${taskChange} DESC, t.id LIMIT 1
      ) t ON true
      WHERE p."archivedAt" IS NULL AND p."completedAt" IS NULL
    ),
    selected AS (
      SELECT *, count(*) OVER ()::int AS "totalCount"
      FROM recent ORDER BY "changedAt" DESC, "projectId" LIMIT ${limit}
    )
    SELECT s.*, stats.*
    FROM selected s
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS "taskCount",
             (count(*) FILTER (WHERE t.status = 'DONE'))::int AS "doneCount"
      FROM "Task" t
      WHERE t."projectId" = s."projectId" AND t."workspaceId" = s."workspaceId"
        AND t."archivedAt" IS NULL AND t.status <> 'CANCELLED'
    ) stats
    ORDER BY "changedAt" DESC, "projectId"
  `;
  return page(
    rows.map(({ taskId, displayId, title, status, changedAt, ...project }) => ({
      ...project,
      latestTask: { id: taskId, displayId, title, status, changedAt },
    })),
  );
}

async function goneQuiet({ tx, workspaces, limit }: ReadScope, cutoff: Date, asOf: Date) {
  const rows = await tx.$queryRaw<Counted<Omit<HomeQuietItem, 'quietForSeconds'>>[]>`
    WITH workspaces AS (${workspaces}),
    quiet AS (
      SELECT p.id, p."workspaceId", 'PROJECT' AS kind, p.name AS title,
             GREATEST(p."updatedAt", max(${taskChange})) AS "changedAt",
             NULL::text AS "displayId", NULL::"TaskStatus" AS status,
             (count(*) FILTER (WHERE t.status = 'DONE'))::int AS "doneCount",
             count(*)::int AS "taskCount"
      FROM "Project" p
      JOIN workspaces w ON w.id = p."workspaceId"
      JOIN "Task" t ON t."projectId" = p.id AND t."workspaceId" = p."workspaceId"
      WHERE p."archivedAt" IS NULL AND p."completedAt" IS NULL
        AND t."archivedAt" IS NULL AND t.status <> 'CANCELLED'
      GROUP BY p.id
      HAVING bool_or(t.status IN ${inFlight}) AND GREATEST(p."updatedAt", max(${taskChange})) <= ${cutoff}
      UNION ALL
      SELECT t.id, t."workspaceId", 'TASK', t.title, ${taskChange}, t."displayId", t.status, NULL::int, NULL::int
      FROM "Task" t
      JOIN workspaces w ON w.id = t."workspaceId"
      WHERE t."archivedAt" IS NULL AND t.status IN ${inFlight} AND ${taskChange} <= ${cutoff}
    )
    SELECT *, count(*) OVER ()::int AS "totalCount"
    FROM quiet ORDER BY "changedAt", kind, id LIMIT ${limit}
  `;
  return page(
    rows.map((row) => ({
      ...row,
      quietForSeconds: (asOf.getTime() - row.changedAt.getTime()) / 1000,
    })),
  );
}

async function completions(
  { tx, workspaces, limit }: ReadScope,
  lastSnapshot: string | null,
  upper?: string,
  after?: HomeCompletionCursor['last'],
) {
  if (!lastSnapshot) return { totalCount: 0, items: [] };
  const rows = await tx.$queryRaw<Counted<HomeCompletion>[]>`
    WITH workspaces AS (${workspaces}),
    previous AS (SELECT ${lastSnapshot}::pg_snapshot AS snapshot),
    completed AS (
      SELECT p.id, p."workspaceId", 'PROJECT' AS kind, p.name AS title,
             p."completedAt", NULL::int AS number, NULL::text AS url
      FROM "Project" p
      JOIN workspaces w ON w.id = p."workspaceId"
      CROSS JOIN previous
      WHERE p."archivedAt" IS NULL AND p."completedAt" IS NOT NULL
        AND p."homeCompletionXid" >= pg_snapshot_xmin(previous.snapshot)::text::bigint
        AND NOT pg_visible_in_snapshot(p."homeCompletionXid"::text::xid8, previous.snapshot)
        ${upper ? Prisma.sql`AND pg_visible_in_snapshot(p."homeCompletionXid"::text::xid8, ${upper}::pg_snapshot)` : Prisma.empty}
      UNION ALL
      SELECT pr.id, pr."workspaceId", 'PULL_REQUEST', pr.title, pr."mergedAt", pr.number, pr.url
      FROM "PullRequest" pr
      JOIN workspaces w ON w.id = pr."workspaceId"
      JOIN "Task" t ON t.id = pr."taskId" AND t."workspaceId" = pr."workspaceId"
      CROSS JOIN previous
      WHERE t."archivedAt" IS NULL AND pr.status = 'MERGED' AND pr."mergedAt" IS NOT NULL
        AND pr."homeCompletionXid" >= pg_snapshot_xmin(previous.snapshot)::text::bigint
        AND NOT pg_visible_in_snapshot(pr."homeCompletionXid"::text::xid8, previous.snapshot)
        ${upper ? Prisma.sql`AND pg_visible_in_snapshot(pr."homeCompletionXid"::text::xid8, ${upper}::pg_snapshot)` : Prisma.empty}
    )
    SELECT *, ${upper ? Prisma.sql`0` : Prisma.sql`count(*) OVER ()::int`} AS "totalCount"
    FROM completed
    ${
      after
        ? Prisma.sql`WHERE "completedAt" < ${new Date(after.completedAt)}
      OR ("completedAt" = ${new Date(after.completedAt)} AND (kind, id) > (${after.kind}, ${after.id}))`
        : Prisma.empty
    }
    ORDER BY "completedAt" DESC, kind, id LIMIT ${limit}
  `;
  return page(rows);
}

export const homeResolvers = {
  Query: {
    homeCompletionPage: async (_parent, { workspaceId, after }, { prisma, userId }) => {
      const scopeId = workspaceId ?? null;
      if (scopeId !== null) await requireWorkspaceAccess(prisma, scopeId, userId);
      const cursor = after == null ? undefined : await verifyHomeCompletionCursor(after, userId);
      if (cursor && cursor.workspaceId !== scopeId)
        throw invalidInput('Home completion scope changed');
      const page = await prisma.$transaction(
        async (tx) => {
          const workspaces = homeWorkspaces(userId, scopeId);
          const membership = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM (${workspaces}) scope ORDER BY id`;
          const workspaceIds = membership.map(({ id }) => id);
          if (
            cursor &&
            (workspaceIds.length !== cursor.workspaceIds.length ||
              workspaceIds.some((id, index) => id !== cursor.workspaceIds[index]))
          ) {
            throw invalidInput('Home completion scope changed');
          }
          const [{ snapshot: current }] = await tx.$queryRaw<{ snapshot: string }[]>`
          SELECT pg_current_snapshot()::text AS snapshot
        `;
          const before = cursor
            ? cursor.before
            : (
                await tx.user.findUniqueOrThrow({
                  where: { id: userId },
                  select: { homeCompletionSnapshot: true },
                })
              ).homeCompletionSnapshot;
          const snapshot = cursor?.snapshot ?? current;
          const asOf = cursor?.asOf ?? new Date().toISOString();
          const { items } = await completions(
            { tx, workspaces, limit: MAX_LIMIT + 1 },
            before,
            snapshot,
            cursor?.last,
          );
          return { items, before, snapshot, asOf, workspaceIds };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      const { items: found, before, snapshot, asOf, workspaceIds } = page;
      const items = found.slice(0, MAX_LIMIT);
      const last = items.at(-1);
      const nextCursor =
        last && found.length > MAX_LIMIT
          ? await signHomeCompletionCursor(userId, {
              workspaceId: scopeId,
              workspaceIds,
              before,
              snapshot,
              asOf,
              last: { completedAt: last.completedAt.toISOString(), kind: last.kind, id: last.id },
            })
          : null;
      return {
        items,
        nextCursor,
        visitToken:
          scopeId === null && !nextCursor
            ? await signHomeVisit(userId, new Date(asOf), snapshot)
            : null,
      };
    },
    home: async (_parent, args, { prisma, userId }, info) => {
      const limit = args.limit ?? 5;
      if (limit < 1 || limit > MAX_LIMIT) {
        throw invalidInput(`Home limit must be between 1 and ${MAX_LIMIT}`);
      }
      if (args.workspaceId != null) await requireWorkspaceAccess(prisma, args.workspaceId, userId);
      const workspaces = homeWorkspaces(userId, args.workspaceId);

      if (selectsOnlyNeedsCount(info.fieldNodes)) {
        const [{ totalCount }] = await prisma.$queryRaw<{ totalCount: number }[]>`
          SELECT count(*)::int AS "totalCount" ${openHomeDecisions(workspaces, userId)}
        `;
        return { needsYou: { totalCount } };
      }
      const asOf = new Date();
      const cutoff = new Date(asOf.getTime() - TWO_DAYS_MS);

      const { snapshot, ...home } = await prisma.$transaction(
        async (tx) => {
          const scope = { tx, workspaces, limit };
          // Use the same MVCC snapshot for the completion rows and their visit proof.
          const [{ snapshot }] = await tx.$queryRaw<{ snapshot: string }[]>`
            SELECT pg_current_snapshot()::text AS snapshot
          `;
          const { lastHomeVisitAt: lastVisitedAt, homeCompletionSnapshot } =
            await tx.user.findUniqueOrThrow({
              where: { id: userId },
              select: { lastHomeVisitAt: true, homeCompletionSnapshot: true },
            });
          const [decisions, movingProjects, quiet, sinceLastVisit] = await Promise.all([
            needsYou(scope, userId, args.includeFullDecisionQueue === true),
            moving(scope, cutoff),
            goneQuiet(scope, cutoff, asOf),
            completions(scope, homeCompletionSnapshot),
          ]);
          return {
            ...decisions,
            snapshot,
            asOf,
            lastVisitedAt,
            moving: movingProjects,
            goneQuiet: quiet,
            sinceLastVisit,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      const visitToken =
        args.workspaceId == null ? await signHomeVisit(userId, asOf, snapshot) : null;
      return { ...home, visitToken };
    },
  } satisfies Pick<QueryResolvers, 'home' | 'homeCompletionPage'>,
  Mutation: {
    recordHomeVisit: async (_parent, { visitToken }, { prisma, userId }) => {
      const { asOf, snapshot } = await verifyHomeVisit(visitToken, userId);
      // Only advance to a snapshot that still sees every previously visible transaction.
      await prisma.$executeRaw`
        UPDATE "User" SET "lastHomeCompletionSnapshot" = ${snapshot},
          "lastHomeVisitAt" = GREATEST("lastHomeVisitAt", ${asOf}), "updatedAt" = CURRENT_TIMESTAMP
        WHERE id = ${userId} AND ("lastHomeCompletionSnapshot" IS NULL OR (
          pg_snapshot_xmax(${snapshot}::pg_snapshot) >= pg_snapshot_xmax("lastHomeCompletionSnapshot"::pg_snapshot)
          AND NOT EXISTS (
            SELECT 1 FROM pg_snapshot_xip(${snapshot}::pg_snapshot) AS pending(xid)
            WHERE pg_visible_in_snapshot(pending.xid, "lastHomeCompletionSnapshot"::pg_snapshot)
          )
        ))
      `;
      return true;
    },
  } satisfies Pick<MutationResolvers, 'recordHomeVisit'>,
};
