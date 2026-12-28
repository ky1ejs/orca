import { ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  DecisionStatus,
  type DecisionQueueQuery,
  type DecisionSummaryFragment,
} from '../../graphql/__generated__/generated.js';
import {
  useDecisionQueue,
  useMe,
  useUndoDecision,
  useWorkspaceDecisions,
} from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { HOME } from '../../navigation/routes.js';
import { Button } from '../ui/Button.js';
import { DecisionDetail } from './DecisionDetail.js';

import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { DecisionAsker, DecisionStatusBadge } from './DecisionStatusBadge.js';

/** How many answered decisions the page shows. */
const RECENT_ANSWERED = 10;

type RankedItem = DecisionQueueQuery['home']['needsYou']['items'][number];
type QueueItem = {
  blockedTaskCount: number;
  decision: Pick<RankedItem['decision'], 'id' | 'displayId' | 'title' | 'status' | 'updatedAt'>;
};
type Receipt = { id: string; displayId: string; title: string; answeredAt: string };

export function DecisionsView({ decisionRef }: { decisionRef?: string }) {
  const { navigate } = useNavigation();
  const { currentWorkspace } = useWorkspace();
  const result = useDecisionQueue();
  const { refetch: refresh } = result;
  const [automaticId, setAutomaticId] = useState<string>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const queue = result.items ?? [];
  const answeredAtById = new Map(receipts.map(({ id, answeredAt }) => [id, answeredAt]));
  // An answer can beat the refreshed rank list to the client. Suppress that
  // stale row while allowing a later reopen to return it to the queue.
  const open = queue.filter(({ decision }) => {
    const answeredAt = answeredAtById.get(decision.id);
    return (
      decision.status === DecisionStatus.Open &&
      (!answeredAt || Date.parse(decision.updatedAt) > Date.parse(answeredAt))
    );
  });
  const ready = open.filter(({ decision }) => !skipped.includes(decision.id));
  const current = decisionRef
    ? open.find(({ decision }) => decision.id === decisionRef || decision.displayId === decisionRef)
    : (ready.find(({ decision }) => decision.id === automaticId) ?? ready[0]);
  const automaticSelection = !decisionRef && result.items ? current?.decision.id : automaticId;
  useLayoutEffect(() => {
    setAutomaticId(automaticSelection);
  }, [automaticSelection]);
  const ref = decisionRef ?? current?.decision.displayId;
  const activeId = current?.decision.id ?? ref;
  const activeRef = useRef(activeId);
  const readyRef = useRef(ready);
  useLayoutEffect(() => {
    activeRef.current = activeId;
    readyRef.current = ready;
  }, [activeId, ready]);
  const refetch = () => refresh({ requestPolicy: 'network-only' });

  function select(item: QueueItem | undefined) {
    navigate(
      item
        ? { view: 'decision', id: item.decision.id, displayId: item.decision.displayId }
        : { view: 'decisions' },
    );
  }

  function next(after: string) {
    const ready = readyRef.current;
    const index = ready.findIndex(({ decision }) => decision.id === after);
    select(
      index === -1
        ? ready[0]
        : (ready[index + 1] ?? ready.find(({ decision }) => decision.id !== after)),
    );
  }

  return (
    <div className="grid min-h-screen gap-6 md:grid-cols-[minmax(12rem,20rem)_minmax(0,45rem)] md:gap-8 xl:gap-12">
      <aside className="min-w-0 border-b border-edge bg-surface-raised p-4 md:border-r md:border-b-0 md:p-6">
        <Button variant="quiet" onClick={() => navigate(HOME)}>
          ← Home
        </Button>
        <details className="mt-3 md:hidden">
          <summary className="cursor-pointer text-label-md">{open.length} decisions left</summary>
          <QueueList items={open} current={current} skipped={skipped} select={select} />
        </details>
        <div className="hidden md:block" data-testid="decisions-waiting-on-you">
          <h2 className="mt-4 text-label-md">
            {open.length} {open.length === 1 ? 'decision' : 'decisions'} left
          </h2>
          <QueueList items={open} current={current} skipped={skipped} select={select} />
        </div>
        <OtherDecisions workspaceId={currentWorkspace?.id ?? ''} />
      </aside>
      <section
        aria-label="Selected decision"
        className="min-w-0 px-5 pb-10 md:pt-8 md:pr-6 md:pl-0"
      >
        {receipts.length > 0 && (
          <ul className="mb-4 space-y-2" aria-label="Answers recorded">
            {[...receipts].reverse().map((receipt) => (
              <AnswerReceipt
                key={receipt.answeredAt + receipt.id}
                receipt={receipt}
                reopened={() => {
                  setReceipts((items) => items.filter((item) => item !== receipt));
                  setSkipped((ids) => ids.filter((id) => id !== receipt.id));
                  navigate({ view: 'decision', id: receipt.id, displayId: receipt.displayId });
                  refetch();
                }}
              />
            ))}
          </ul>
        )}
        {result.error && (
          <p role="alert" className="mb-4 text-body text-error">
            Couldn't load the queue.{' '}
            <Button variant="quiet" onClick={refetch}>
              Try again
            </Button>
          </p>
        )}
        {ref ? (
          <DecisionDetail
            key={decisionRef ?? current?.decision.id ?? ref}
            decisionRef={ref}
            followWorkspace={!!decisionRef}
            blockedTaskCount={current?.blockedTaskCount}
            onSkip={(id) => {
              setSkipped((ids) => (ids.includes(id) ? ids : [...ids, id]));
              next(id);
            }}
            onAnswered={(receipt) => {
              setReceipts((items) => [...items, receipt]);
              // Recording can finish after the decider opens another row.
              if (activeRef.current === receipt.displayId || activeRef.current === receipt.id) {
                next(receipt.id);
              }
              refetch();
            }}
          />
        ) : result.items ? (
          <section className="space-y-3">
            <h1 className="text-heading-lg font-semibold">
              {open.length ? 'Decisions saved for later' : 'You’re all caught up'}
            </h1>
            {open.length ? (
              <Button onClick={() => setSkipped([])}>Resume skipped decisions</Button>
            ) : (
              <Button variant="quiet" onClick={() => navigate({ view: 'my-tasks' })}>
                See your to-dos
              </Button>
            )}
          </section>
        ) : !result.error ? (
          <p role="status">Loading decisions…</p>
        ) : null}
      </section>
    </div>
  );
}

function QueueList({
  items,
  current,
  skipped,
  select,
}: {
  items: QueueItem[];
  current: QueueItem | undefined;
  skipped: string[];
  select: (item: QueueItem) => void;
}) {
  return (
    <ul className="mt-3 space-y-1" aria-label="Open decisions">
      {items.map((item) => {
        const { decision, blockedTaskCount } = item;
        const active = current?.decision.id === decision.id;
        return (
          <li key={decision.id}>
            <Button
              data-testid="queue-decision"
              aria-current={active ? 'true' : undefined}
              variant="quiet"
              onClick={() => {
                if (!active) select(item);
              }}
              className={`h-auto min-h-10 w-full justify-items-start py-2 text-left [&>span]:items-start ${active ? 'bg-surface-hover text-fg' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`w-6 shrink-0 text-center tabular-nums ${blockedTaskCount >= 5 ? 'text-permission' : ''}`}
              >
                {blockedTaskCount}
              </span>
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">
                  {blockedTaskCount} {blockedTaskCount === 1 ? 'task' : 'tasks'} held up.{' '}
                </span>
                {decision.title}
                {skipped.includes(decision.id) && (
                  <span className="block text-label-sm text-fg-muted">Skipped</span>
                )}
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function AnswerReceipt({ receipt, reopened }: { receipt: Receipt; reopened: () => void }) {
  const { undoDecision, fetching } = useUndoDecision();
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo(allowAcknowledged = false) {
    setError(null);
    try {
      const result = await undoDecision(receipt.id, {
        answeredAt: receipt.answeredAt,
        allowAcknowledged,
      });
      if (
        result.error?.graphQLErrors.some(
          (entry) => entry.extensions?.code === 'ANSWER_ACKNOWLEDGED',
        )
      ) {
        setAcknowledged(true);
      } else if (result.error) {
        setError(graphQLErrorMessage(result.error));
      } else if (result.data?.reopenDecision) {
        reopened();
      }
    } catch {
      setError('Couldn’t undo the answer. Try again.');
    }
  }

  return (
    <li className="rounded-lg border border-edge bg-surface-band p-3 wrap-anywhere">
      <p role="status" className="text-body text-fg-secondary">
        Answer recorded for {receipt.title}.
        {acknowledged && ' The asker has already acknowledged this answer.'}
      </p>
      {acknowledged ? (
        <>
          <Button variant="secondary" busy={fetching} onClick={() => void undo(true)}>
            Reopen anyway
          </Button>
          <Button variant="quiet" disabled={fetching} onClick={() => setAcknowledged(false)}>
            Keep answer
          </Button>
        </>
      ) : (
        <Button variant="quiet" busy={fetching} onClick={() => void undo()}>
          Undo
        </Button>
      )}
      {error && (
        <p role="alert" className="text-body text-error">
          {error}
        </p>
      )}
    </li>
  );
}

function OtherDecisions({ workspaceId }: { workspaceId: string }) {
  const { data: meData } = useMe();
  const open = useWorkspaceDecisions(workspaceId, DecisionStatus.Open);
  const answered = useWorkspaceDecisions(workspaceId, DecisionStatus.Answered, RECENT_ANSWERED);
  const waitingOnOthers = (open.data?.decisions ?? []).filter(
    (decision) => decision.decider.id !== meData?.me?.id,
  );

  return (
    <details className="mt-4 text-body-sm text-fg-secondary">
      <summary className="cursor-pointer py-2">Other decisions</summary>
      <div className="space-y-4">
        <DecisionSection
          title="Waiting on others"
          decisions={waitingOnOthers}
          empty="No one else has a decision open in this workspace."
          currentWorkspaceId={workspaceId}
          showDecider
          testId="decisions-waiting-on-others"
        />
        <DecisionSection
          title="Recently answered"
          decisions={answered.data?.decisions ?? []}
          empty="No recent answers in this workspace."
          currentWorkspaceId={workspaceId}
          showDecider
          testId="decisions-answered"
        />
      </div>
    </details>
  );
}

function DecisionSection({
  title,
  decisions,
  empty,
  currentWorkspaceId,
  showDecider = false,
  testId,
}: {
  title: string;
  decisions: DecisionSummaryFragment[];
  empty?: string;
  currentWorkspaceId: string;
  showDecider?: boolean;
  testId: string;
}) {
  return (
    <section data-testid={testId}>
      <SectionHeading title={title} count={decisions.length} />
      {decisions.length === 0 ? (
        <p className="text-body-sm text-fg-faint">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {decisions.map((decision) => (
            <li key={decision.id}>
              <DecisionRow
                decision={decision}
                otherWorkspace={
                  decision.workspace.id !== currentWorkspaceId ? decision.workspace.name : null
                }
                showDecider={showDecider}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One decision in a list: opens it on click. */
function DecisionRow({
  decision,
  otherWorkspace = null,
  showDecider = false,
}: {
  decision: DecisionSummaryFragment;
  /** The decision's workspace name, when it isn't the open one. */
  otherWorkspace?: string | null;
  showDecider?: boolean;
}) {
  const { navigate } = useNavigation();
  const open = () => navigate({ view: 'decision', id: decision.id, displayId: decision.displayId });
  const blocked = decision.blockedTasks.length;
  const details = [
    <span className="inline-flex items-center gap-1">
      Asked by <DecisionAsker asker={decision.askedBy} />
    </span>,
    showDecider && `${decision.decider.name} decides`,
    blocked > 0 && `Blocks ${blocked} ${blocked === 1 ? 'task' : 'tasks'}`,
    formatRelativeTime(decision.answeredAt ?? decision.createdAt),
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={open}
      data-testid="decision-row"
      className="group w-full text-left flex items-start gap-3 px-3 py-2.5 bg-surface-raised border border-edge-subtle rounded-md transition-colors hover:bg-surface-hover/40 hover:border-edge"
    >
      <span className="text-fg-muted font-mono text-code flex-shrink-0 pt-0.5">
        {decision.displayId}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-fg text-body-sm max-md:line-clamp-2 max-md:break-words md:truncate">
          {decision.title ?? decision.question}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-label-sm text-fg-faint">
          {otherWorkspace && (
            <span className="text-fg-muted bg-surface-inset rounded-sm px-1.5">
              {otherWorkspace}
            </span>
          )}
          {details.map((detail, index) => (
            <span key={index} className="inline-flex items-center gap-2">
              {index > 0 && <span aria-hidden="true">·</span>}
              {detail}
            </span>
          ))}
        </span>
      </span>
      {decision.status !== DecisionStatus.Open && <DecisionStatusBadge status={decision.status} />}
      <ArrowUpRight
        className={`${iconSize.xs} text-fg-faint opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mt-1`}
      />
    </button>
  );
}
