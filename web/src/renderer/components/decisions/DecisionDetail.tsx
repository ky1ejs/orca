import { uploadFiles } from '../../graphql/uploads.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { MessageAttachments } from '../attachments/MessageAttachments.js';
import {
  AttachmentDropHighlight,
  ComposerDropSlots,
  useAttachmentDrop,
} from '../attachments/AttachmentDrop.js';
import { useRef, useEffect, useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import {
  DecisionAskerType,
  DecisionProjectLinksDocument,
  type DecisionProjectLinksQuery,
  DecisionStatus,
  type AnswerDecisionInput,
  type DecisionDetailFragment,
} from '../../graphql/__generated__/generated.js';
import {
  useAcknowledgeDecision,
  useAnswerDecision,
  useCancelDecision,
  useDecision,
  useMe,
  useReopenDecision,
} from '../../hooks/useGraphQL.js';
import { useWorkspace } from '../../workspace/context.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { CollapsibleContent } from '../shared/CollapsibleContent.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { TaskLinkRow } from '../tasks/TaskLinkRow.js';
import { CommentsSection } from '../comments/CommentsSection.js';
import { DecisionAsker, DecisionStatusBadge } from './DecisionStatusBadge.js';
import { useNavigation } from '../../navigation/context.js';
import { useQuery, type CombinedError } from 'urql';

/** A decision's page, by its ID or display ID. */
export function DecisionDetail({ decisionRef }: { decisionRef: string }) {
  const { data, fetching, error } = useDecision(decisionRef);
  const { data: meData } = useMe();
  const { answerDecision } = useAnswerDecision();
  const { cancelDecision } = useCancelDecision();
  const { reopenDecision } = useReopenDecision();
  const { acknowledgeDecision } = useAcknowledgeDecision();
  const { currentWorkspace, switchWorkspace } = useWorkspace();

  const decision = data?.decision;
  const [{ data: links }] = useQuery({
    query: DecisionProjectLinksDocument,
    variables: { id: decision?.id ?? '' },
    pause: !decision,
  });
  // A decision from another workspace (from "Waiting on you" or a link) opens
  // in its own workspace, so its tasks, members and live updates are its own.
  const decisionSlug = decision?.workspace.slug;
  useEffect(() => {
    if (decisionSlug && currentWorkspace && decisionSlug !== currentWorkspace.slug) {
      switchWorkspace(decisionSlug);
    }
  }, [decisionSlug, currentWorkspace, switchWorkspace]);

  if (!decision) {
    if (fetching || (!data && !error)) {
      return (
        <div className="px-4 max-md:pt-4 md:px-6 text-body-sm text-fg-faint">Loading decision…</div>
      );
    }
    return (
      <div className="px-4 max-md:pt-4 md:px-6 text-body-sm text-error" role="alert">
        {error ? `Couldn't load decision: ${error.message}` : 'Decision not found.'}
      </div>
    );
  }

  const failure = (result: { error?: CombinedError }) =>
    result.error ? graphQLErrorMessage(result.error) : null;

  return (
    <DecisionDetailContent
      key={decision.id}
      decision={decision}
      blockedProjects={links?.decision?.blockedProjects}
      meId={meData?.me?.id ?? null}
      onAnswer={async (input) => failure(await answerDecision(decision.id, input))}
      onCancel={async () => failure(await cancelDecision(decision.id))}
      onReopen={async () => failure(await reopenDecision(decision.id))}
      onAcknowledge={async () => failure(await acknowledgeDecision(decision.id))}
    >
      <CommentsSection subject={{ kind: 'decision', id: decision.id }} />
    </DecisionDetailContent>
  );
}

/** Each action resolves to the server's error message, or null when it worked. */
interface DecisionActions {
  onAnswer: (input: AnswerDecisionInput) => Promise<string | null>;
  onCancel: () => Promise<string | null>;
  onReopen: () => Promise<string | null>;
  onAcknowledge: () => Promise<string | null>;
}

/** The pick for "None of these", which the server takes as `noneOfTheOptions`. */
const NONE_OF_THESE = 'none';

export function DecisionDetailContent({
  decision,
  blockedProjects = [],
  meId,
  children,
  ...actions
}: {
  decision: DecisionDetailFragment;
  blockedProjects?: NonNullable<DecisionProjectLinksQuery['decision']>['blockedProjects'];
  meId: string | null;
  /** Shown after the decision's own sections, such as its comments. */
  children?: ReactNode;
} & DecisionActions) {
  const { navigate } = useNavigation();
  const blockedCount = blockedProjects.length + decision.blockedTasks.length;
  const isDecider = meId !== null && decision.decider.id === meId;
  // Only a person who asked acknowledges here. An agent or bot files through
  // someone's account, often its decider's, and acknowledges through its own
  // tools; a click here would take the answer off its list before it acts.
  const isAsker =
    meId !== null &&
    decision.askedBy.type === DecisionAskerType.Person &&
    decision.askedBy.user?.id === meId;
  const isOpen = decision.status === DecisionStatus.Open;
  const [selection, setSelection] = useState<{ key: string | null; version: string } | null>(null);
  const chosen = selection?.version === decision.updatedAt ? selection.key : null;
  const setChosen = (key: string | null) => setSelection({ key, version: decision.updatedAt });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const message = await action().catch(() => 'Submission failed. Try again.');
    setBusy(false);
    setError(message);
    return message;
  };

  const canChoose = isOpen && isDecider && decision.options.length > 0;

  return (
    <div className="px-4 max-md:pt-4 md:px-6 pb-10 max-w-3xl" data-testid="decision-detail">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-fg-muted font-mono text-code">{decision.displayId}</span>
        <DecisionStatusBadge status={decision.status} />
      </div>
      <h1 className="text-heading-lg font-semibold text-fg mb-4">{decision.question}</h1>

      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-body-sm mb-8">
        <dt className="text-fg-faint">Asked by</dt>
        <dd className="text-fg">
          <DecisionAsker asker={decision.askedBy} />
          {decision.askedBy.user && decision.askedBy.user.name !== decision.askedBy.name && (
            <span className="text-fg-faint"> for {decision.askedBy.user.name}</span>
          )}
          <span className="text-fg-faint"> · {formatRelativeTime(decision.createdAt)}</span>
        </dd>
        <dt className="text-fg-faint">Decider</dt>
        <dd className="text-fg">
          {isDecider ? `${decision.decider.name} (you)` : decision.decider.name}
        </dd>
      </dl>

      <div className="space-y-8">
        {decision.background && (
          <section>
            <SectionHeading title="Background" />
            <CollapsibleContent key={decision.id} toggleClassName="mt-1">
              <MarkdownRenderer content={decision.background} />
            </CollapsibleContent>
          </section>
        )}

        {decision.options.length > 0 && (
          <section>
            <SectionHeading title="Options" count={decision.options.length} />
            <div
              role={canChoose ? 'radiogroup' : 'list'}
              aria-label="Options"
              className="space-y-2"
            >
              {decision.options.map((option) => (
                <DecisionOptionCard
                  key={option.key}
                  option={option}
                  recommended={option.key === decision.recommendedOption}
                  chosen={
                    decision.status === DecisionStatus.Answered &&
                    option.key === decision.chosenOption
                  }
                  selectable={canChoose}
                  selected={chosen === option.key}
                  onSelect={() => setChosen(option.key)}
                />
              ))}
              {canChoose && (
                <DecisionOptionCard
                  option={{ key: '', title: 'None of these', consequence: null }}
                  recommended={false}
                  chosen={false}
                  selectable
                  selected={chosen === NONE_OF_THESE}
                  onSelect={() => setChosen(NONE_OF_THESE)}
                />
              )}
            </div>
            {decision.recommendedOption && decision.recommendationReason && (
              <p className="mt-3 text-body-sm text-fg-muted">
                <span className="font-medium text-fg">Why {decision.recommendedOption}: </span>
                {decision.recommendationReason}
              </p>
            )}
          </section>
        )}

        {isOpen ? (
          <OpenDecisionActions
            decision={decision}
            isDecider={isDecider}
            chosen={chosen}
            busy={busy}
            onAnswer={async (answer, files) => {
              const message = await run(async () =>
                actions.onAnswer({
                  ...(chosen === NONE_OF_THESE
                    ? { noneOfTheOptions: true }
                    : chosen && { chosenOption: chosen }),
                  ...(answer && { answer }),
                  ...(files?.length && {
                    ifUpdatedAt: decision.updatedAt,
                    uploadIds: await uploadFiles('DECISION_ANSWER', decision.id, files),
                  }),
                }),
              );
              // An answered decision shows its outcome; a reopened one starts with no pick.
              if (!message) setChosen(null);
            }}
            onCancel={() => run(actions.onCancel)}
          />
        ) : (
          <ClosedDecision
            decision={decision}
            isAsker={isAsker}
            busy={busy}
            onReopen={() => run(actions.onReopen)}
            onAcknowledge={() => run(actions.onAcknowledge)}
          />
        )}

        {error && (
          <p className="text-body-sm text-error" role="alert">
            {error}
          </p>
        )}

        {decision.earlierAnswers.length > 0 && (
          <section data-testid="decision-earlier-answers">
            <SectionHeading title="Earlier answers" count={decision.earlierAnswers.length} />
            <div className="space-y-2">
              {decision.earlierAnswers.map((earlier) => (
                <div
                  key={earlier.id}
                  className="rounded-md border border-edge-subtle px-4 py-3 space-y-2"
                >
                  <AnswerSummary decision={decision} answer={earlier} />
                  <p className="text-body-sm text-fg-faint">
                    Reopened by {earlier.reopenedBy?.name ?? 'someone'} ·{' '}
                    {formatRelativeTime(earlier.reopenedAt)}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {blockedCount > 0 && (
          <section>
            <SectionHeading title="Waiting on this" count={blockedCount} />
            <div className="space-y-1.5">
              {blockedProjects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() =>
                    navigate({ view: 'project', id: project.id, projectName: project.name })
                  }
                  className="w-full text-left px-3 py-2 bg-surface-raised border border-edge-subtle rounded-md hover:bg-surface-hover/40 hover:border-edge"
                >
                  <span className="text-fg-muted text-label-sm mr-2">Project</span>{' '}
                  <span className="text-fg text-body-sm break-words">{project.name}</span>
                </button>
              ))}
              {decision.blockedTasks.map((task) => (
                <TaskLinkRow key={task.id} task={task} />
              ))}
            </div>
          </section>
        )}
        {children}
      </div>
    </div>
  );
}

function DecisionOptionCard({
  option,
  recommended,
  chosen,
  selectable,
  selected,
  onSelect,
}: {
  option: DecisionDetailFragment['options'][number];
  recommended: boolean;
  chosen: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2">
        {option.key && <span className="font-mono text-code text-fg-muted">{option.key}</span>}
        <span className="text-body-sm font-medium text-fg">{option.title}</span>
        {recommended && (
          <span className="text-label-xs font-medium text-info bg-info-muted rounded-full px-1.5 py-0.5">
            Recommended
          </span>
        )}
        {chosen && (
          <span className="text-label-xs font-medium text-success bg-success-muted rounded-full px-1.5 py-0.5">
            Chosen
          </span>
        )}
      </span>
      {option.consequence && (
        <span className="block mt-1 ml-6 text-body-sm text-fg-muted">{option.consequence}</span>
      )}
    </>
  );
  const border = selected || chosen ? 'border-accent' : 'border-edge-subtle';

  if (!selectable) {
    return (
      <div role="listitem" className={`px-3 py-2.5 bg-surface-raised border rounded-md ${border}`}>
        {body}
      </div>
    );
  }
  return (
    <label
      className={`flex items-start gap-3 px-3 py-2.5 bg-surface-raised border rounded-md cursor-pointer transition-colors hover:bg-surface-hover/40 ${border}`}
    >
      <input
        type="radio"
        name="decision-option"
        checked={selected}
        onChange={onSelect}
        className="mt-1 accent-accent"
      />
      <span className="flex-1">{body}</span>
    </label>
  );
}

const SECONDARY_BUTTON =
  'px-3 py-1.5 text-label-md rounded-md border border-edge text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors disabled:opacity-50';
const PRIMARY_BUTTON =
  'px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5';

function OpenDecisionActions({
  decision,
  isDecider,
  chosen,
  busy,
  onAnswer,
  onCancel,
}: {
  decision: DecisionDetailFragment;
  isDecider: boolean;
  chosen: string | null;
  busy: boolean;
  onAnswer: (answer: string, files: File[]) => Promise<void>;
  onCancel: () => void;
}) {
  const picker = useAttachmentPicker();
  const [answer, setAnswer] = useState('');
  const dropTarget = useRef<HTMLDivElement>(null);
  const drag = useAttachmentDrop(dropTarget, picker.select, busy || !isDecider);
  const hasOptions = decision.options.length > 0;
  const trimmed = answer.trim();
  const noneOfThese = chosen === NONE_OF_THESE;
  // With options, an answer names one or says none fits, so the asker never
  // has to guess which option words alone mean.
  const ready = hasOptions ? chosen !== null && (!noneOfThese || trimmed !== '') : trimmed !== '';
  const hint = !hasOptions
    ? null
    : chosen === null && trimmed !== ''
      ? 'Which option does your answer mean? Pick one above, or None of these.'
      : noneOfThese && trimmed === ''
        ? 'Say why none of the options fits.'
        : null;

  if (!isDecider) {
    return (
      <section className="flex items-center justify-between gap-4 rounded-md bg-surface-inset px-4 py-3">
        <p className="text-body-sm text-fg-muted">Waiting on {decision.decider.name} to decide.</p>
        <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY_BUTTON}>
          Cancel decision
        </button>
      </section>
    );
  }

  return (
    <section>
      <SectionHeading title="Your answer" />
      <div ref={dropTarget} data-file-composer>
        <textarea
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          aria-label="Your answer"
          placeholder={
            hasOptions ? 'Add a note, or say why none of the options fits' : 'Your answer'
          }
          rows={3}
          className="w-full px-3 py-2 bg-surface-raised border border-edge-control rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge resize-y"
        />
        <ComposerDropSlots drag={drag} />
        <AttachmentPicker picker={picker} disabled={busy} />
        <AttachmentDropHighlight target={dropTarget} drag={drag} name="your answer" />
      </div>
      {hint && <p className="mt-1 text-body-sm text-fg-muted">{hint}</p>}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void onAnswer(trimmed, picker.files)}
          className={PRIMARY_BUTTON}
        >
          {busy && <LoaderCircle className={`${iconSize.xs} animate-spin`} />}
          {chosen && !noneOfThese ? `Choose ${chosen}` : 'Record answer'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY_BUTTON}>
          Cancel decision
        </button>
      </div>
    </section>
  );
}

function ClosedDecision({
  decision,
  isAsker,
  busy,
  onReopen,
  onAcknowledge,
}: {
  decision: DecisionDetailFragment;
  isAsker: boolean;
  busy: boolean;
  onReopen: () => void;
  onAcknowledge: () => void;
}) {
  const answered = decision.status === DecisionStatus.Answered;
  return (
    <section data-testid="decision-outcome">
      <SectionHeading
        title={answered ? 'Decision' : 'Cancelled'}
        action={
          <button type="button" onClick={onReopen} disabled={busy} className={SECONDARY_BUTTON}>
            Reopen
          </button>
        }
      />
      {answered ? (
        <div className="rounded-md border border-edge-subtle bg-surface-raised px-4 py-3 space-y-2">
          <AnswerSummary decision={decision} answer={decision} />
          <div className="flex items-center justify-between gap-4 text-body-sm text-fg-faint">
            {decision.acknowledgedAt ? (
              <p>
                Acknowledged by{' '}
                {decision.askedBy.type === DecisionAskerType.Person
                  ? (decision.acknowledgedBy?.name ?? decision.askedBy.name)
                  : decision.askedBy.name}{' '}
                · {formatRelativeTime(decision.acknowledgedAt)}
              </p>
            ) : (
              <>
                <p>Not yet acknowledged by {decision.askedBy.name}</p>
                {isAsker && (
                  <button
                    type="button"
                    onClick={onAcknowledge}
                    disabled={busy}
                    className={SECONDARY_BUTTON}
                  >
                    Acknowledge
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="text-body-sm text-fg-muted">
          No one needs to answer this any more. Reopen it to ask again.
        </p>
      )}
    </section>
  );
}

/** Who answered, with the chosen option or "none of the options", then the answer's words. */
function AnswerSummary({
  decision,
  answer,
}: {
  decision: DecisionDetailFragment;
  answer: Pick<
    DecisionDetailFragment,
    'chosenOption' | 'answer' | 'noneOfTheOptions' | 'answeredBy' | 'answeredAt' | 'attachments'
  > & { chosenOptionTitle?: string | null };
}) {
  // An earlier answer keeps its option's title, since the options can change after a reopen.
  const title =
    answer.chosenOptionTitle ??
    decision.options.find((option) => option.key === answer.chosenOption)?.title;
  const chosen = answer.chosenOption && title ? { key: answer.chosenOption, title } : null;
  const name = answer.answeredBy?.name ?? 'Someone';
  return (
    <>
      <p className="text-body-sm text-fg">
        {chosen ? (
          <>
            <span className="font-medium">
              {name} chose {chosen.key}:
            </span>{' '}
            {chosen.title}
          </>
        ) : (
          <span className="font-medium">
            {answer.noneOfTheOptions ? `${name} chose none of the options` : `${name} answered`}
          </span>
        )}
        {answer.answeredAt && (
          <span className="text-fg-faint"> · {formatRelativeTime(answer.answeredAt)}</span>
        )}
      </p>
      {answer.answer && <MarkdownRenderer content={answer.answer} />}
      {!!answer.attachments?.length && <MessageAttachments attachments={answer.attachments} />}
    </>
  );
}
