import type { PrismaClient } from '../__generated__/prisma/client.js';
import type { ChangeEventResolvers, QueryResolvers } from '../__generated__/graphql.js';
import { requireWorkspaceAccess } from '../auth/workspace.js';
import { readChanges } from '../change-feed/read.js';
import { MAX_DECISION_NUMBER } from './decision.js';
import { parseDecisionDisplayId } from './decision-display-id.js';
import { invalidInput } from './errors.js';

/** The change feed: any member reads their workspace's (docs/changes.md). */

const MAX_IDS = 100;

function checkIds(name: string, ids: readonly string[] | null | undefined): string[] {
  const unique = [...new Set((ids ?? []).map((id) => id.trim()).filter(Boolean))];
  if (unique.length > MAX_IDS) throw invalidInput(`Give at most ${MAX_IDS} ${name}`);
  return unique;
}

/**
 * Task IDs, with display IDs such as ORCA-42 looked up in the workspace. IDs
 * are taken as given, so a task deleted since still matches its events. Task
 * IDs never contain a dash.
 */
async function taskIds(
  prisma: PrismaClient,
  workspaceId: string,
  refs: string[],
): Promise<string[]> {
  const displayIds = refs.filter((ref) => ref.includes('-')).map((ref) => ref.toUpperCase());
  if (displayIds.length === 0) return refs;
  const found = new Map(
    (
      await prisma.task.findMany({
        where: { workspaceId, displayId: { in: displayIds } },
        select: { id: true, displayId: true },
      })
    ).map((task) => [task.displayId, task.id]),
  );
  return refs.map((ref) => {
    if (!ref.includes('-')) return ref;
    const id = found.get(ref.toUpperCase());
    if (!id) {
      throw invalidInput(
        `No task ${ref} in this workspace. A display ID names nothing once its task is deleted or the slug changes: watch tasks by ID.`,
      );
    }
    return id;
  });
}

/** Decision IDs, with display IDs such as ORCA-D3 looked up in the workspace. */
async function decisionIds(
  prisma: PrismaClient,
  workspace: { id: string; slug: string },
  refs: string[],
): Promise<string[]> {
  const numbers = refs.flatMap((ref) => {
    const displayId = parseDecisionDisplayId(ref);
    return displayId?.slug === workspace.slug && displayId.number <= MAX_DECISION_NUMBER
      ? [displayId.number]
      : [];
  });
  const found = new Map(
    numbers.length === 0
      ? []
      : (
          await prisma.decision.findMany({
            where: { workspaceId: workspace.id, number: { in: numbers } },
            select: { id: true, number: true },
          })
        ).map((decision) => [decision.number, decision.id]),
  );
  return refs.map((ref) => {
    const displayId = parseDecisionDisplayId(ref);
    if (!displayId) return ref;
    const id = displayId.slug === workspace.slug ? found.get(displayId.number) : undefined;
    if (!id) {
      throw invalidInput(
        `No decision ${ref} in this workspace. A display ID names nothing once the slug changes: watch decisions by ID.`,
      );
    }
    return id;
  });
}

export const changeFeedResolvers = {
  Query: {
    changes: async (_parent, args, context) => {
      const { workspace } = await requireWorkspaceAccess(
        context.prisma,
        args.workspaceId,
        context.userId,
      );
      return readChanges(context.prisma, workspace.id, {
        after: args.after,
        first: args.first,
        events: args.events ?? undefined,
        taskIds: await taskIds(context.prisma, workspace.id, checkIds('taskIds', args.taskIds)),
        projectIds: checkIds('projectIds', args.projectIds),
        decisionIds: await decisionIds(
          context.prisma,
          workspace,
          checkIds('decisionIds', args.decisionIds),
        ),
      });
    },
  } satisfies Pick<QueryResolvers, 'changes'>,
  ChangeEvent: {
    cursor: (event) => String(event.seq),
    event: (event) => event.eventType,
    occurredAt: (event) => event.createdAt,
  } satisfies ChangeEventResolvers,
};
