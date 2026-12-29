import { ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  DecisionStatus,
  type DecisionQueueQuery,
  type DecisionSummaryFragment,
} from '../../graphql/__generated__/generated.js';
import { useDecisionQueue, useMe, useWorkspaceDecisions } from '../../hooks/useGraphQL.js';
import { Button } from '../ui/Button.js';
import { AnswerReceipt, type DecisionAnswerReceipt } from './AnswerReceipt.js';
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
  decision: RankedItem['decision'];
};

export function DecisionsView({ decisionRef }: { decisionRef?: string }) {
  const { navigate } = useNavigation();
  const { currentWorkspace } = useWorkspace();
  const result = useDecisionQueue();
  const { refetch: refresh } = result;
  const [order, setOrder] = useState<'impact' | 'newest'>('impact');
  const [automaticId, setAutomaticId] = useState<string>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [receipts, setReceipts] = useState<DecisionAnswerReceipt[]>([]);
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
  if (order === 'newest') {
    // The full queue is already loaded. Stable sorting preserves rank for ties.
    open.sort((a, b) => Date.parse(b.decision.createdAt) - Date.parse(a.decision.createdAt));
  }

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
  const queuePane = useRef<HTMLElement>(null);
  const phoneQueue = useRef<HTMLDetailsElement>(null);
  const detailPane = useRef<HTMLElement>(null);
  const focusDetail = useRef(false);
  const activeRef = useRef(activeId);
  useLayoutEffect(() => {
    if (focusDetail.current) detailPane.current?.focus({ preventScroll: true });
    focusDetail.current = false;
  }, [ref]);
  useLayoutEffect(() => {
    const pane = queuePane.current;
    const row = pane?.querySelector(
      '[data-testid="decisions-waiting-on-you"] [aria-current="true"]',
    );
    if (pane && row?.getClientRects().length) {
      const viewport = pane.getBoundingClientRect();
      const selected = row.getBoundingClientRect();
      if (selected.top < viewport.top || selected.bottom > viewport.bottom) {
        pane.scrollTop += selected.top - viewport.top - 16;
      }
    }
  }, [activeId]);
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
    focusDetail.current = true;
    const ready = readyRef.current;
    const index = ready.findIndex(({ decision }) => decision.id === after);
    select(
      index === -1
        ? ready[0]
        : (ready[index + 1] ?? ready.find(({ decision }) => decision.id !== after)),
    );
  }

  return (
    <div className="grid gap-6 md:h-full md:grid-cols-[clamp(14rem,26vw,22rem)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
      <aside
        ref={queuePane}
        aria-label="Decision queue"
        className="min-w-0 border-b border-edge bg-surface-raised p-4 md:overflow-y-auto md:overscroll-y-contain md:border-r md:border-b-0 md:p-6"
      >
        <Button variant="quiet" onClick={() => navigate({ view: 'home' })}>
          ← Home
        </Button>
        <label className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-fg-muted">
          Sort by
          <select
            className="focus-ring min-h-9 min-w-0 max-w-full rounded-md border border-edge-control bg-surface px-2 text-label-sm text-fg touch:min-h-11"
            value={order}
            onChange={(event) => setOrder(event.target.value === 'newest' ? 'newest' : 'impact')}
          >
            <option value="impact">Most blocked tasks</option>
            <option value="newest">Newest first</option>
          </select>
        </label>
        <details ref={phoneQueue} className="mt-3 md:hidden">
          <summary className="cursor-pointer py-2 text-label-md touch:min-h-11">
            {open.length} decisions left
          </summary>
          <QueueList
            items={open}
            current={current}
            skipped={skipped}
            select={(item) => {
              if (phoneQueue.current) phoneQueue.current.open = false;
              focusDetail.current = true;
              select(item);
            }}
          />
        </details>
        <div className="hidden md:block" data-testid="decisions-waiting-on-you">
          <h2 className="mt-4 text-label-md">
            {open.length} {open.length === 1 ? 'decision' : 'decisions'} left
          </h2>
          <QueueList items={open} current={current} skipped={skipped} select={select} />
        </div>
        <OtherDecisions workspaceId={currentWorkspace?.id ?? ''} />
      </aside>
      <div className="min-w-0 md:flex md:min-h-0 md:flex-col">
        {receipts.length > 0 && (
          <div className="px-5 md:max-h-[35dvh] md:shrink-0 md:overflow-y-auto md:overscroll-y-contain md:px-8 md:pt-5">
            <ul className="mx-auto max-w-[45rem] space-y-2" aria-label="Answers recorded">
              {[...receipts].reverse().map((receipt) => (
                <AnswerReceipt
                  key={receipt.answeredAt + receipt.id}
                  receipt={receipt}
                  reopened={() => {
                    setReceipts((items) => items.filter((item) => item !== receipt));
                    setSkipped((ids) => ids.filter((id) => id !== receipt.id));
                    focusDetail.current = true;
                    navigate({ view: 'decision', id: receipt.id, displayId: receipt.displayId });
                    refetch();
                  }}
                />
              ))}
            </ul>
          </div>
        )}
        {/* Only the reading pane remounts on selection, so the next decision
            starts at the top and pending Undo confirmations stay mounted. */}
        <section
          key={ref}
          ref={detailPane}
          aria-label="Selected decision"
          tabIndex={0}
          className="focus-ring min-w-0 px-5 pb-10 md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-y-contain md:p-8"
        >
          <div className="mx-auto max-w-[45rem]">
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
          </div>
        </section>
      </div>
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
              className={`h-auto min-h-10 w-full justify-items-start border border-transparent py-2 text-left [&>span]:w-full [&>span]:min-w-0 ${active ? 'border-edge bg-surface-hover text-fg' : ''}`}
            >
              <span className="min-w-0 space-y-1 wrap-anywhere">
                <span className="block text-body-sm font-medium text-fg">{decision.title}</span>
                <span className="block text-label-sm text-fg-muted">
                  {[
                    decision.workspace?.name?.trim(),
                    decision.askedBy?.name?.trim() && `Asked by ${decision.askedBy.name.trim()}`,
                    Number.isFinite(Date.parse(decision.createdAt)) && (
                      <time
                        key="raised"
                        dateTime={decision.createdAt}
                        title={new Date(decision.createdAt).toLocaleString()}
                      >
                        Raised {formatRelativeTime(decision.createdAt)}
                      </time>
                    ),
                  ]
                    .filter(Boolean)
                    .map((part, index) => (
                      <span key={index}>
                        {index > 0 && ' · '}
                        {part}
                      </span>
                    ))}
                </span>
                <span
                  className={`block text-label-sm ${blockedTaskCount >= 5 ? 'text-permission' : 'text-fg-muted'}`}
                >
                  {blockedTaskCount
                    ? `${blockedTaskCount} ${blockedTaskCount === 1 ? 'task' : 'tasks'} held up`
                    : 'No tasks held up'}
                  {skipped.includes(decision.id) && ' · Skipped'}
                </span>
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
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
      <summary className="cursor-pointer py-2 touch:min-h-11">Other decisions</summary>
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
      className="group w-full text-left flex items-start gap-3 px-3 py-2.5 bg-surface-raised border border-edge-subtle rounded-md transition-colors touch:min-h-11 hover:bg-surface-hover/40 hover:border-edge"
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
