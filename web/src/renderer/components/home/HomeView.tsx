import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useClient, useMutation, useQuery } from 'urql';
import {
  DecisionStatus,
  HomeOverviewDocument,
  HomeCompletionPageDocument,
  RecordHomeVisitDocument,
  type AnswerDecisionInput,
  type HomeDecisionRowFragment,
  type HomeOverviewQuery,
} from '../../graphql/__generated__/generated.js';
import {
  decisionRequiresOpening,
  quickAnswerRequiresReview,
} from '../../graphql/decision-cache.js';
import { useAnswerDecision } from '../../hooks/useGraphQL.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { useWorkspace } from '../../workspace/context.js';
import { AnswerReceipt, type DecisionAnswerReceipt } from '../decisions/AnswerReceipt.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { HomeLink, useHomeLink } from './HomeLink.js';
import { HomeActivity } from './HomeActivity.js';

const EVERYWHERE = 'all';
const PAGE_SIZE = 5;
const MAX_ROWS = 100;
const REFRESH_MS = 15_000;

type Overview = HomeOverviewQuery['home'];
type Completion = Overview['sinceLastVisit']['items'][number];
type CompletionPage = {
  rows: Completion[];
  nextCursor: string | null;
  visitToken: string | null;
};

export type HomeReceipt = DecisionAnswerReceipt & { workspaceId: string };

function completionKey({ kind, id }: Completion) {
  return `${kind}:${id}`;
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function HomeView({
  onNewTask,
  receipts,
  onAnswer,
  onUndo,
}: {
  onNewTask: (workspaceId?: string) => void;
  receipts: HomeReceipt[];
  onAnswer: (receipt: HomeReceipt) => void;
  onUndo: (receipt: HomeReceipt) => void;
}) {
  const { workspaces } = useWorkspace();
  const [filter, setFilter] = useState(EVERYWHERE);
  const [completions, setCompletions] = useState<Completion[]>([]);
  const acknowledged = useRef(false);
  const [completionLimit, setCompletionLimit] = useState(PAGE_SIZE);
  const workspaceId = workspaces.some(({ id }) => id === filter) ? filter : undefined;
  const [, recordVisit] = useMutation(RecordHomeVisitDocument);
  const client = useClient();
  const scope = workspaceId ?? EVERYWHERE;
  const [pages, setPages] = useState<Record<string, CompletionPage>>({});
  const [pendingScope, setPendingScope] = useState<string>();
  const [failedScope, setFailedScope] = useState<string>();
  const page = pages[scope];
  const pendingPage = pendingScope === scope;
  const visibleLimit = failedScope === scope && !page ? MAX_ROWS : completionLimit;

  async function loadCompletionPage() {
    if (pendingScope !== undefined) return;
    setPendingScope(scope);
    setFailedScope(undefined);
    try {
      const result = await client
        .query(
          HomeCompletionPageDocument,
          {
            workspaceId,
            after: page?.nextCursor ?? undefined,
          },
          { requestPolicy: 'network-only' },
        )
        .toPromise();
      const latest = result.data?.homeCompletionPage;
      if (!latest || result.error) {
        setFailedScope(scope);
        if (
          page &&
          result.error?.graphQLErrors.some(
            ({ extensions }) => extensions?.code === 'BAD_USER_INPUT',
          )
        ) {
          setPages((previous) => {
            const next = { ...previous };
            delete next[scope];
            return next;
          });
        }
        return;
      }
      setPages((previous) => ({
        ...previous,
        [scope]: {
          rows: [...(page?.rows ?? []), ...latest.items],
          nextCursor: latest.nextCursor,
          visitToken: latest.visitToken,
        },
      }));
      setCompletions((previous) => {
        const keys = new Set(latest.items.map(completionKey));
        return [...previous.filter((item) => !keys.has(completionKey(item))), ...latest.items].sort(
          (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
        );
      });
    } catch {
      setFailedScope(scope);
    } finally {
      setPendingScope(undefined);
    }
  }

  const [decisionLimit, setDecisionLimit] = useState(PAGE_SIZE);
  const [actionLimit, setActionLimit] = useState(PAGE_SIZE);
  const [{ data, error, operation, stale }, reexecute] = useQuery({
    query: HomeOverviewDocument,
    variables: {
      workspaceId,
      limit: Math.max(decisionLimit, actionLimit, Math.min(visibleLimit, MAX_ROWS)),
    },
    requestPolicy: 'cache-and-network',
  });
  // urql retains the last result during a variable change. Do not draw the
  // previous workspace’s sections under the newly selected workspace.
  const home = operation?.variables.workspaceId === workspaceId ? data?.home : undefined;
  const refresh = useCallback(() => reexecute({ requestPolicy: 'network-only' }), [reexecute]);

  useEffect(() => {
    function refreshWhenVisible() {
      if (!document.hidden) refresh();
    }
    const timer = window.setInterval(refreshWhenVisible, REFRESH_MS);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [refresh]);

  useEffect(() => {
    const latest = home?.sinceLastVisit.items;
    if (!latest?.length || stale || error) return;
    // Retain the completions from this visit after the server advances its baseline.
    setCompletions((previous) => {
      const keys = new Set(latest.map(completionKey));
      return [...latest, ...previous.filter((item) => !keys.has(completionKey(item)))].sort(
        (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
      );
    });
  }, [home, stale, error]);

  const scopedCompletions = useMemo(
    () =>
      completions.filter((item) =>
        workspaceId
          ? item.workspaceId === workspaceId
          : workspaces.some(({ id }) => id === item.workspaceId),
      ),
    [completions, workspaceId, workspaces],
  );

  useEffect(() => {
    if (!home || acknowledged.current || pendingPage) return;
    let proof = page?.visitToken;
    if (page && !page.rows.every((item) => workspaces.some(({ id }) => id === item.workspaceId)))
      return;
    if (!page) {
      if (stale || error || !home?.visitToken) return;
      const { items, totalCount } = home.sinceLastVisit;
      if (items.length !== totalCount || totalCount > completionLimit) return;
      const shown = new Set(scopedCompletions.slice(0, completionLimit).map(completionKey));
      if (!items.every((item) => shown.has(completionKey(item)))) return;
      proof = home.visitToken;
    }
    if (!proof) return;
    // The proof advances the whole snapshot. Only send it after the render
    // has every completion in view, including any beyond the first page.
    acknowledged.current = true;
    void recordVisit({ visitToken: proof }).then(
      (result) => {
        if (!result.data?.recordHomeVisit) acknowledged.current = false;
      },
      () => {
        acknowledged.current = false;
      },
    );
  }, [
    home,
    stale,
    error,
    completionLimit,
    scopedCompletions,
    recordVisit,
    page,
    pendingPage,
    workspaces,
  ]);

  let displayedCompletions = scopedCompletions.slice(0, visibleLimit);
  if (page) {
    const pagedRows = page.rows.filter((item) =>
      workspaces.some(({ id }) => id === item.workspaceId),
    );
    const seen = new Set(pagedRows.map(completionKey));
    const other = scopedCompletions.filter((item) => !seen.has(completionKey(item)));
    displayedCompletions = [...pagedRows, ...other].sort(
      (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
    );
  }

  const needsYou = home?.needsYou.totalCount;
  const visibleReceipts = receipts.filter(
    (receipt) => !workspaceId || receipt.workspaceId === workspaceId,
  );
  const openRows = (items: HomeDecisionRowFragment[]) =>
    items.filter(
      ({ decision }) =>
        decision.status === DecisionStatus.Open &&
        !receipts.some(
          ({ id, answeredAt }) =>
            id === decision.id && Date.parse(decision.updatedAt) <= Date.parse(answeredAt),
        ),
    );

  return (
    <div className="mx-auto w-full px-5 pt-6 pb-14 lg:px-10 lg:pt-9">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div aria-live="polite">
          <h1 className="text-heading-xl font-bold">
            {needsYou === undefined
              ? 'Home'
              : needsYou === 0
                ? 'Nothing needs you right now'
                : `${plural(needsYou, 'thing')} ${needsYou === 1 ? 'needs' : 'need'} you`}
          </h1>
          {home && (
            <p className="mt-1 text-body text-fg-secondary">
              {home.waitingTotal === 0
                ? 'No tasks are waiting on your answers.'
                : `${plural(home.waitingTotal, 'task')} ${home.waitingTotal === 1 ? 'is' : 'are'} waiting on your answers.`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field
            type="select"
            label="Show work from"
            value={workspaceId ?? EVERYWHERE}
            options={[
              { value: EVERYWHERE, label: 'Everywhere' },
              ...workspaces.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onChange={(id) => {
              setDecisionLimit(PAGE_SIZE);
              setActionLimit(PAGE_SIZE);
              setCompletionLimit(PAGE_SIZE);
              setFilter(id);
            }}
          />
          <Button
            variant="secondary"
            size="lg"
            className="max-md:hidden"
            onClick={() => onNewTask(workspaceId)}
          >
            New task
          </Button>
        </div>
      </header>
      {error && (
        <p role="alert" className="mb-4 text-body text-error">
          Couldn’t {home ? 'refresh' : 'load'} Home.{' '}
          <Button variant="quiet" onClick={refresh}>
            Try again
          </Button>
        </p>
      )}
      {!home && !error && <p role="status">Loading Home…</p>}
      {home && (
        <div className="grid gap-9 lg:grid-cols-[minmax(0,1fr)_minmax(340px,30%)] lg:gap-12">
          <div className="min-w-0 space-y-9">
            {visibleReceipts.length > 0 && (
              <ul className="space-y-2" aria-label="Answers recorded">
                {[...visibleReceipts].reverse().map((receipt) => (
                  <AnswerReceipt
                    key={receipt.id + receipt.answeredAt}
                    receipt={receipt}
                    reopened={() => {
                      onUndo(receipt);
                      refresh();
                    }}
                  />
                ))}
              </ul>
            )}
            <DecisionSection
              key={`decisions:${workspaceId ?? EVERYWHERE}`}
              title="Decisions"
              rows={openRows(home.decisions.items).slice(0, decisionLimit)}
              limit={decisionLimit}
              total={home.decisions.totalCount}
              onMore={() =>
                setDecisionLimit((previous) => Math.min(MAX_ROWS, previous + PAGE_SIZE))
              }
              onAnswer={onAnswer}
              refresh={refresh}
              first
            />
            <DecisionSection
              key={`actions:${workspaceId ?? EVERYWHERE}`}
              title="Only you can do these"
              rows={openRows(home.actions.items).slice(0, actionLimit)}
              limit={actionLimit}
              total={home.actions.totalCount}
              onMore={() => setActionLimit((previous) => Math.min(MAX_ROWS, previous + PAGE_SIZE))}
              onAnswer={onAnswer}
              refresh={refresh}
            />
          </div>
          <HomeActivity
            home={home}
            completions={displayedCompletions}
            completionError={failedScope === scope}
            loadingCompletions={pendingPage}
            moreCompletions={
              page?.nextCursor || (!page && home.sinceLastVisit.totalCount > MAX_ROWS)
                ? () => void loadCompletionPage()
                : !page &&
                    Math.max(home.sinceLastVisit.totalCount, scopedCompletions.length) >
                      completionLimit
                  ? () => setCompletionLimit((previous) => previous + PAGE_SIZE)
                  : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

function DecisionSection({
  title,
  rows,
  total,
  limit,
  onMore,
  onAnswer,
  refresh,
  first = false,
}: {
  title: string;
  rows: HomeDecisionRowFragment[];
  total: number;
  limit: number;
  onMore: () => void;
  onAnswer: (receipt: HomeReceipt) => void;
  refresh: () => void;
  first?: boolean;
}) {
  if (!total && !rows.length) return null;
  return (
    <section aria-label={title}>
      <SectionHeading
        title={title}
        count={total}
        action={
          first &&
          rows.length > 0 && (
            <HomeLink
              entry={{ view: 'decision', displayId: rows[0].decision.displayId }}
              slug={rows[0].decision.workspace.slug}
              className="inline-flex min-h-8 items-center text-label-md underline underline-offset-4 max-md:min-h-11 touch:min-h-11"
            >
              Clear them one by one
            </HomeLink>
          )
        }
      />
      <ul>
        {rows.map((row, index) => (
          <DecisionRow
            key={row.decision.id}
            row={row}
            compact={!first}
            featured={first && index === 0}
            onAnswer={onAnswer}
            refresh={refresh}
          />
        ))}
      </ul>
      {total > limit && limit < MAX_ROWS && (
        <Button variant="quiet" onClick={onMore} className="mt-2">
          Show {Math.min(PAGE_SIZE, total - limit)} more
        </Button>
      )}
    </section>
  );
}

function DecisionRow({
  row: { decision, blockedTaskCount },
  compact,
  featured,
  onAnswer,
  refresh,
}: {
  row: HomeDecisionRowFragment;
  compact: boolean;
  featured: boolean;
  onAnswer: (receipt: HomeReceipt) => void;
  refresh: () => void;
}) {
  const { open } = useHomeLink();
  const { answerDecision, fetching } = useAnswerDecision();
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const highImpact = decisionRequiresOpening(blockedTaskCount);
  const requiresReview = highImpact || review;
  const target = { view: 'decision', id: decision.id, displayId: decision.displayId } as const;
  const recommendation = decision.options.find(({ key }) => key === decision.recommendedOption);
  const done = compact;
  const quickLabel = done ? 'Done' : recommendation?.title;
  const linkLabel = requiresReview
    ? 'Open decision'
    : quickLabel
      ? 'Other options'
      : 'View decision';

  async function answer() {
    if (fetching || requiresReview || !quickLabel) return;
    setError('');
    const input: AnswerDecisionInput = {
      quickAnswer: true,
      ifUpdatedAt: decision.updatedAt,
      ...(done ? { answer: 'Done' } : { chosenOption: recommendation?.key }),
    };

    try {
      const result = await answerDecision(decision.id, input);
      if (result.error) {
        if (!active.current) return;
        if (
          quickAnswerRequiresReview(result.error) ||
          result.error.graphQLErrors.some(
            ({ message }) =>
              message.includes('quickAnswer') &&
              message.includes('AnswerDecisionInput') &&
              /not defined|unknown field/i.test(message),
          )
        ) {
          setReview(true);
          open(target, decision.workspace.slug);
        } else {
          setError(graphQLErrorMessage(result.error));
        }
      } else {
        const answer = result.data?.answerDecision;
        if (answer?.answeredAt) {
          onAnswer({
            id: decision.id,
            title: decision.title,
            displayId: decision.displayId,
            workspaceId: decision.workspace.id,
            answeredAt: answer.answeredAt,
          });
        } else if (active.current) {
          setError('Couldn’t record the answer. Try again.');
        }
      }
    } catch {
      if (active.current) setError('Couldn’t record the answer. Try again.');
    } finally {
      if (active.current) refresh();
    }
  }

  const detailLink = (
    <HomeLink
      entry={target}
      slug={decision.workspace.slug}
      label={`${linkLabel} for ${decision.title}`}
      className={`inline-flex min-h-8 items-center text-body text-fg-secondary underline-offset-4 max-md:min-h-11 touch:min-h-11 ${featured ? 'max-md:w-full max-md:justify-center' : ''} ${featured && (requiresReview || !quickLabel) ? 'max-md:min-h-12! max-md:rounded-md max-md:bg-accent max-md:px-3 max-md:font-semibold max-md:text-on-accent max-md:hover:bg-accent-hover' : ''}`}
    >
      {linkLabel}
    </HomeLink>
  );
  const titleLink = (
    <HomeLink
      entry={target}
      slug={decision.workspace.slug}
      className="wrap-anywhere touch:inline-flex touch:min-h-11 touch:items-center"
    >
      {decision.title}
    </HomeLink>
  );
  const quickButton = quickLabel && !requiresReview && (
    <Button
      variant={compact ? 'secondary' : 'primary'}
      size={compact ? 'sm' : 'lg'}
      busy={fetching}
      aria-label={`${quickLabel} for ${decision.title}`}
      className={
        compact
          ? 'shrink-0 max-md:min-h-11'
          : `h-auto min-h-10 py-2 wrap-anywhere max-md:min-h-12! ${featured ? 'max-md:w-full' : ''}`
      }
      onClick={() => void answer()}
    >
      {quickLabel}
    </Button>
  );
  if (compact) {
    return (
      <li className="border-b border-edge-subtle py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-body">
            {titleLink}
            <p className="text-label-sm text-fg-muted">
              {decision.workspace.name} · {formatRelativeTime(decision.createdAt)}
              {blockedTaskCount > 0 && (
                <>
                  {' '}
                  ·{' '}
                  <span className={requiresReview ? 'font-semibold text-permission' : ''}>
                    {plural(blockedTaskCount, 'task')} waiting
                  </span>
                </>
              )}
            </p>
          </div>
          {quickButton || detailLink}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-body text-error">
            {error}
          </p>
        )}
      </li>
    );
  }

  return (
    <li
      className={`grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-4 border-b border-edge-subtle py-4 ${featured ? 'max-md:grid-cols-1 max-md:rounded-xl max-md:border-0 max-md:bg-surface-band max-md:p-4' : ''}`}
    >
      {featured && (
        <p
          className={`text-label-md md:hidden ${highImpact ? 'text-permission' : 'text-fg-secondary'}`}
        >
          {blockedTaskCount > 0
            ? `Holds up ${plural(blockedTaskCount, 'task')}`
            : 'Holds up no tasks'}
        </p>
      )}
      <div className={`text-center ${featured ? 'max-md:hidden' : ''}`}>
        <span
          className={`block tabular-nums ${highImpact ? 'text-heading-xl font-bold text-permission' : 'text-heading-md font-semibold text-fg-secondary'}`}
        >
          {blockedTaskCount}
        </span>
        <span className="block text-label-sm text-fg-muted">
          {blockedTaskCount === 1 ? 'task waits' : 'tasks wait'}
        </span>
      </div>
      <div className="min-w-0">
        <h3
          className={`text-heading-sm ${featured ? 'max-md:text-heading-md max-md:font-semibold' : ''}`}
        >
          {titleLink}
        </h3>
        {recommendation && decision.recommendationReason && (
          <p className="mt-1 text-body text-fg-secondary wrap-anywhere">
            {decision.recommendationReason}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {quickButton}
          {detailLink}
          <span className="ml-auto text-label-sm text-fg-muted">
            {decision.displayId} · {formatRelativeTime(decision.createdAt)}
          </span>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-body text-error">
            {error}
          </p>
        )}
      </div>
    </li>
  );
}
