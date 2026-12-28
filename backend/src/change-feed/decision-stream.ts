import { setTimeout as delay } from 'node:timers/promises';
import { Repeater } from 'graphql-yoga';
import type { Decision, PrismaClient } from '../__generated__/prisma/client.js';

export interface DecisionStreamEvent {
  decision: Decision | null;
}

const POLL_INTERVAL_MS = 1000;

async function readDecisionChanges(
  prisma: PrismaClient,
  userId: string,
  previous: Map<string, number> | undefined,
) {
  const workspace = { deletedAt: null, memberships: { some: { userId } } };
  // Read the heads first. All events at or below these heads have committed.
  const heads = await prisma.changeFeedHead.findMany({
    where: { workspace },
    select: { workspaceId: true, seq: true },
  });
  const current = new Map(heads.map(({ workspaceId, seq }) => [workspaceId, seq]));
  const refresh =
    !previous ||
    previous.size !== current.size ||
    heads.some(({ workspaceId }) => !previous.has(workspaceId));
  const ranges = heads.flatMap(({ workspaceId, seq }) => {
    const after = previous?.get(workspaceId);
    return after !== undefined && seq > after
      ? [{ workspaceId, seq: { gt: after, lte: seq } }]
      : [];
  });
  if (ranges.length === 0) return { current, refresh, decisions: [] };

  const changed = await prisma.changeEvent.groupBy({
    by: ['decisionId'],
    where: { OR: ranges, eventType: 'DECISION_CHANGED' },
  });
  const ids = changed.flatMap(({ decisionId }) => (decisionId ? [decisionId] : []));
  if (ids.length === 0) return { current, refresh, decisions: [] };

  // Recheck access when loading payloads. Membership can change after reading the heads.
  const decisions = await prisma.decision.findMany({ where: { id: { in: ids }, workspace } });
  return { current, refresh, decisions };
}

/** Streams committed changes from every backend connected to the same database. */
export function streamDecisions(prisma: PrismaClient, userId: string) {
  return new Repeater<DecisionStreamEvent>(async (push, stop) => {
    const abort = new AbortController();
    stop.then(() => abort.abort());
    const { signal } = abort;
    let cursors: Map<string, number> | undefined;

    while (!signal.aborted) {
      try {
        const { current, refresh, decisions } = await readDecisionChanges(prisma, userId, cursors);
        if (signal.aborted) break;
        cursors = current;
        // A fresh query covers everything through these heads, including the
        // history of newly joined workspaces. The stream starts after the heads.
        if (refresh) await push({ decision: null });
        for (const decision of decisions) await push({ decision });
      } catch (error) {
        if (!signal.aborted) {
          console.warn('Could not read decision changes. Retrying from the last cursor.', error);
        }
      }

      try {
        await delay(POLL_INTERVAL_MS, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  });
}
