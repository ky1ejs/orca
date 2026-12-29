import { uploadFiles } from '../../graphql/uploads.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { MessageAttachments } from '../attachments/MessageAttachments.js';
import {
  AttachmentDropHighlight,
  ComposerDropSlots,
  useAttachmentDrop,
} from '../attachments/AttachmentDrop.js';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  DecisionAskerType,
  DecisionKind,
  DecisionEditsDocument,
  TaskStatus,
  DecisionProjectLinksDocument,
  type DecisionProjectLinksQuery,
  DecisionStatus,
  type AnswerDecisionInput,
  type DecisionDetailFragment,
  type DecisionMetadataFragment,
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
import { Button } from '../ui/Button.js';
import { OptionCard } from '../ui/OptionCard.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { TaskLinkRow } from '../tasks/TaskLinkRow.js';
import { CommentsSection } from '../comments/CommentsSection.js';
import { DecisionAsker, DecisionStatusBadge } from './DecisionStatusBadge.js';
import { useNavigation } from '../../navigation/context.js';
import { useQuery, type CombinedError } from 'urql';

/** A decision's page, by its ID or display ID. */
export function DecisionDetail({
  decisionRef,
  followWorkspace = true,
  blockedTaskCount,
  onSkip,
  onAnswered,
}: {
  decisionRef: string;
  followWorkspace?: boolean;
  blockedTaskCount?: number;
  onSkip?: (id: string) => void;
  onAnswered?: (receipt: {
    id: string;
    displayId: string;
    title: string;
    answeredAt: string;
  }) => void;
}) {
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
  const earlier = decision?.earlierAnswers[0];
  const [{ data: edits }] = useQuery({
    query: DecisionEditsDocument,
    variables: { id: decision?.id ?? '' },
    pause: !earlier || decision?.status !== DecisionStatus.Open,
    requestPolicy: 'cache-and-network',
  });
  // An addressed decision belongs to its own workspace. The queue's automatic
  // selection keeps the workspace where the decider opened the queue.
  const decisionSlug = decision?.workspace.slug;
  const workspaceSlug = currentWorkspace?.slug;
  const ensureDecisionWorkspace = useCallback(() => {
    if (decisionSlug && workspaceSlug && decisionSlug !== workspaceSlug) {
      switchWorkspace(decisionSlug);
    }
  }, [decisionSlug, workspaceSlug, switchWorkspace]);
  useEffect(() => {
    if (followWorkspace) ensureDecisionWorkspace();
  }, [ensureDecisionWorkspace, followWorkspace]);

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
      blockedTaskCount={blockedTaskCount}
      changedFields={[
        ...new Set(
          (edits?.decision?.askerChangedFieldsSinceReopen ?? [])
            .map((field) => editLabels[field])
            .filter(Boolean),
        ),
      ]}
      onSkip={onSkip && (() => onSkip(decision.id))}
      onOpenTarget={ensureDecisionWorkspace}
      onAnswer={async (input) => {
        const result = await answerDecision(decision.id, input);
        const answeredAt = result.data?.answerDecision.answeredAt;
        if (!result.error && answeredAt) {
          onAnswered?.({
            id: decision.id,
            displayId: decision.displayId,
            title: decision.title,
            answeredAt,
          });
        }
        return failure(result);
      }}
      onCancel={async () => failure(await cancelDecision(decision.id))}
      onReopen={async () => failure(await reopenDecision(decision.id))}
      onAcknowledge={async () => failure(await acknowledgeDecision(decision.id))}
    >
      <CommentsSection subject={{ kind: 'decision', id: decision.id }} />
    </DecisionDetailContent>
  );
}

const editLabels: Record<string, string> = {
  question: 'question',
  title: 'title',
  background: 'background',
  options: 'options',
  recommendedOption: 'recommendation',
  recommendationReason: 'recommendation',
  kind: 'type of decision',
  decider: 'decider',
  blockedTasksAdded: 'blocked tasks',
  blockedTasksRemoved: 'blocked tasks',
  blockedProjectsAdded: 'blocked projects',
  blockedProjectsRemoved: 'blocked projects',
};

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
  blockedTaskCount,
  changedFields = [],
  meId,
  children,
  onSkip,
  onOpenTarget,
  ...actions
}: {
  decision: DecisionDetailFragment & DecisionMetadataFragment;
  blockedProjects?: NonNullable<DecisionProjectLinksQuery['decision']>['blockedProjects'];
  blockedTaskCount?: number;
  changedFields?: string[];
  meId: string | null;
  children?: ReactNode;
  onSkip?: () => void;
  onOpenTarget?: () => void;
} & DecisionActions) {
  const { navigate } = useNavigation();
  const activeTasks = decision.blockedTasks.filter(
    ({ status }) => status !== TaskStatus.Done && status !== TaskStatus.Cancelled,
  );
  const blockedCount = blockedTaskCount ?? activeTasks.length;
  const isDecider = meId !== null && decision.decider.id === meId;
  // An agent files through a person's account and acknowledges through its own tools.
  const isAsker =
    meId !== null &&
    decision.askedBy.type === DecisionAskerType.Person &&
    decision.askedBy.user?.id === meId;
  const isOpen = decision.status === DecisionStatus.Open;
  const isAction = decision.kind === DecisionKind.Do || decision.kind === DecisionKind.Check;
  const recommended = decision.options.find(({ key }) => key === decision.recommendedOption)?.key;
  const optionMeaning = (key: string) => {
    const options =
      key === NONE_OF_THESE
        ? decision.options
        : decision.options.filter((option) => option.key === key);
    return JSON.stringify(options.map(({ key, title, consequence }) => [key, title, consequence]));
  };
  const [selection, setSelection] = useState<{ key: string; meaning: string } | null | 'changed'>(
    () => (recommended ? { key: recommended, meaning: optionMeaning(recommended) } : null),
  );
  if (selection && selection !== 'changed' && selection.meaning !== optionMeaning(selection.key)) {
    setSelection('changed');
  }
  const selectionInvalid = selection === 'changed';
  const chosen = selectionInvalid ? null : (selection?.key ?? null);
  const selectOption = (key: string) => setSelection({ key, meaning: optionMeaning(key) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; reveal: boolean } | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const answerStart = useRef<HTMLElement>(null);
  const optionGroup = useId();

  // The pinned answer button can submit while the inline feedback is offscreen.
  useEffect(() => {
    if (error?.reveal) errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  }, [error]);

  const run = async (action: () => Promise<string | null>, reveal = false) => {
    setBusy(true);
    setError(null);
    const message = await action().catch(() => 'Submission failed. Try again.');
    setBusy(false);
    setError(message ? { message, reveal } : null);
    return message;
  };

  const canChoose = isOpen && isDecider && !isAction && decision.options.length > 0;
  const taskCountLabel = `${blockedCount} ${blockedCount === 1 ? 'task' : 'tasks'}`;

  return (
    <article data-testid="decision-detail" className="space-y-5 wrap-anywhere">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 text-label-md text-fg-muted">
          {isOpen && (
            <span className={isDecider && blockedCount > 0 ? 'text-permission' : ''}>
              {blockedCount > 0 ? `Holds up ${taskCountLabel}` : 'Holds up no tasks'}
            </span>
          )}
          {blockedProjects.map((project) => (
            <Button
              key={project.id}
              variant="quiet"
              size="sm"
              aria-label={`Project ${project.name}`}
              onClick={() => {
                onOpenTarget?.();
                navigate({ view: 'project', id: project.id, projectName: project.name });
              }}
            >
              {project.name}
            </Button>
          ))}
          <span>· asked {formatRelativeTime(decision.createdAt)}</span>
          {!isOpen && <DecisionStatusBadge status={decision.status} />}
        </div>
        <h1 className="text-heading-lg font-semibold text-fg">{decision.title}</h1>
        {decision.title !== decision.question && (
          <p className="text-body text-fg-secondary">{decision.question}</p>
        )}
        <p className="text-body-sm text-fg-muted">
          {decision.displayId} · Asked by <DecisionAsker asker={decision.askedBy} /> · Decider:{' '}
          {isDecider ? `${decision.decider.name} (you)` : decision.decider.name}
        </p>
        {isOpen && isDecider && (
          <Button
            variant="secondary"
            onClick={() => {
              answerStart.current?.focus({ preventScroll: true });
              answerStart.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
            }}
          >
            Go to your answer
          </Button>
        )}
      </header>

      {decision.background && (
        <section aria-label={isAction ? 'Steps' : 'Background'} className="space-y-3">
          <SectionHeading title={isAction ? 'Steps' : 'Background'} />
          <MarkdownRenderer content={decision.background} />
        </section>
      )}

      {decision.earlierAnswers.length > 0 && (
        <section
          data-testid="decision-earlier-answers"
          className="space-y-3 rounded-lg bg-surface-band p-4"
        >
          <SectionHeading title="Earlier answers" count={decision.earlierAnswers.length} />
          {decision.earlierAnswers.map((earlier) => (
            <div key={earlier.id}>
              <AnswerSummary decision={decision} answer={earlier} />
              <p className="text-body-sm text-fg-muted">
                Reopened by {earlier.reopenedBy?.name ?? 'someone'} ·{' '}
                {formatRelativeTime(earlier.reopenedAt)}
              </p>
            </div>
          ))}
          {!!changedFields.length && (
            <p className="text-body text-fg-secondary">
              {decision.askedBy.name} changed the {new Intl.ListFormat('en').format(changedFields)}{' '}
              since reopening.
            </p>
          )}
        </section>
      )}

      <section ref={answerStart} tabIndex={-1} aria-label="Answer controls" className="space-y-5">
        {!isAction && decision.options.length > 0 && (
          <section>
            <SectionHeading title={canChoose ? 'Your answer' : 'Options'} />
            {canChoose ? (
              <div role="radiogroup" aria-label="Your answer options" className="space-y-2">
                {decision.options.map((option) => (
                  <OptionCard
                    key={option.key}
                    name={optionGroup}
                    value={option.key}
                    title={option.title}
                    detail={option.consequence ?? undefined}
                    recommended={option.key === recommended}
                    recommendationReason={decision.recommendationReason ?? ''}
                    checked={chosen === option.key}
                    disabled={busy}
                    onChange={selectOption}
                  />
                ))}
                <OptionCard
                  name={optionGroup}
                  value={NONE_OF_THESE}
                  title="None of these"
                  detail="Say what you want instead."
                  checked={chosen === NONE_OF_THESE}
                  disabled={busy}
                  onChange={selectOption}
                />
              </div>
            ) : (
              <ul className="space-y-2">
                {decision.options.map((option) => (
                  <li
                    key={option.key}
                    className="rounded-lg border border-edge bg-surface-raised p-3"
                  >
                    <p className="text-label-md">
                      {option.title}
                      {decision.status === DecisionStatus.Answered &&
                        option.key === decision.chosenOption && (
                          <span className="ml-2 text-success">Chosen</span>
                        )}
                    </p>
                    {option.consequence && (
                      <p className="text-body text-fg-secondary">{option.consequence}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {canChoose && selectionInvalid && (
          <p role="status" className="text-body text-fg-secondary">
            The options changed. Choose an option again before answering.
          </p>
        )}

        {isOpen ? (
          <OpenDecisionActions
            key={isAction ? 'action' : decision.options.length ? 'choice' : 'text'}
            decision={decision}
            isDecider={isDecider}
            isAction={isAction}
            chosen={chosen}
            busy={busy}
            onSkip={onSkip}
            onAnswer={(answer, files) =>
              run(
                async () =>
                  actions.onAnswer({
                    ...(!isAction &&
                      chosen &&
                      (chosen === NONE_OF_THESE
                        ? { noneOfTheOptions: true }
                        : { chosenOption: chosen })),
                    ...(answer && { answer }),
                    ifUpdatedAt: decision.updatedAt,
                    ...(files.length > 0 && {
                      uploadIds: await uploadFiles('DECISION_ANSWER', decision.id, files),
                    }),
                  }),
                true,
              )
            }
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
          <p ref={errorRef} className="text-body text-error" role="alert">
            {error.message}
          </p>
        )}
      </section>

      <div className="space-y-4 border-t border-edge pt-4" data-testid="decision-support">
        {decision.blockedTasks.length > 0 && (
          <section>
            <SectionHeading title="Linked tasks" count={decision.blockedTasks.length} />
            <div className="space-y-1.5">
              {decision.blockedTasks.map((task) => (
                <TaskLinkRow key={task.id} task={task} onBeforeOpen={onOpenTarget} />
              ))}
            </div>
          </section>
        )}
        {children}
        {isOpen && isDecider && (
          <Button variant="danger" onClick={() => void run(actions.onCancel)} disabled={busy}>
            Cancel decision
          </Button>
        )}
      </div>
    </article>
  );
}

function OpenDecisionActions({
  decision,
  isDecider,
  isAction,
  chosen,
  busy,
  onAnswer,
  onCancel,
  onSkip,
}: {
  decision: DecisionDetailFragment & DecisionMetadataFragment;
  isDecider: boolean;
  isAction: boolean;
  chosen: string | null;
  busy: boolean;
  onAnswer: (answer: string, files: File[]) => Promise<string | null>;
  onCancel: () => void;
  onSkip?: () => void;
}) {
  const picker = useAttachmentPicker();
  const fieldId = useId();
  const [answer, setAnswer] = useState('');
  const dropTarget = useRef<HTMLDivElement>(null);
  const drag = useAttachmentDrop(dropTarget, picker.select, busy || !isDecider);
  const hasOptions = !isAction && decision.options.length > 0;
  const trimmed = answer.trim();
  const noneOfThese = chosen === NONE_OF_THESE;
  const ready =
    isAction || (hasOptions ? chosen !== null && (!noneOfThese || !!trimmed) : !!trimmed);

  if (!isDecider) {
    return (
      <section className="flex flex-wrap items-center gap-4 rounded-md bg-surface-band px-4 py-3">
        <p className="text-body text-fg-secondary">Waiting on {decision.decider.name} to decide.</p>
        <Button variant="danger" onClick={onCancel} disabled={busy}>
          Cancel decision
        </Button>
      </section>
    );
  }

  return (
    <section>
      <label htmlFor={fieldId} className="mb-2 block text-label-md text-fg-secondary">
        {hasOptions && noneOfThese
          ? 'Add a note (required)'
          : hasOptions || isAction
            ? 'Add a note (optional)'
            : 'Your answer'}
      </label>
      <div ref={dropTarget} data-file-composer>
        <textarea
          id={fieldId}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          disabled={busy}
          required={noneOfThese || (!hasOptions && !isAction)}
          rows={2}
          className="focus-ring w-full rounded-md border border-edge-control bg-surface-raised px-3 py-2 text-body text-fg"
        />
        <AttachmentPicker picker={picker} disabled={busy} />
        <ComposerDropSlots drag={drag} />
        <AttachmentDropHighlight target={dropTarget} drag={drag} name="your answer" />
      </div>
      {hasOptions && noneOfThese && !trimmed && (
        <p className="mt-1 text-body text-fg-secondary">Say why none of the options fits.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="decision-submit max-md:w-full">
          <Button
            size="lg"
            disabled={!ready}
            busy={busy}
            onClick={() => void onAnswer(trimmed || (isAction ? 'Done' : ''), picker.files)}
            className="max-md:h-12 max-md:w-full"
          >
            {isAction ? 'Done' : 'Answer and open next'}
          </Button>
        </div>
        {onSkip && (
          <Button variant="quiet" disabled={busy} onClick={onSkip}>
            Come back to this
          </Button>
        )}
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
          <Button variant="secondary" onClick={onReopen} busy={busy}>
            Reopen
          </Button>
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
                  <Button variant="secondary" onClick={onAcknowledge} busy={busy}>
                    Acknowledge
                  </Button>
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
