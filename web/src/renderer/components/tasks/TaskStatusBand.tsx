import { useState } from 'react';
import {
  CheckStatus,
  DecisionStatus,
  ReviewStatus,
  TaskStatus,
  type TaskQuery,
} from '../../graphql/__generated__/generated.js';
import {
  decisionRequiresOpening,
  quickAnswerRequiresReview,
  stillBlocks,
} from '../../graphql/decision-cache.js';
import { useAnswerDecision, useDecision, useUndoDecision } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { usePlatform } from '../../platform/usePlatform.js';
import {
  useTaskHeaderControls,
  useTaskLaunching,
  useTaskStartAction,
} from './TaskHeaderContext.js';
import { Button } from '../ui/Button.js';
import { StateBand } from '../ui/StateBand.js';

type Task = NonNullable<TaskQuery['task']>;
type Decision = Task['blockingDecisions'][number];

interface TaskStatusBandProps {
  task: Task;
  meId?: string;
  projectDirectory: string | null;
  directoryLoading: boolean;
  onMutate: () => void;
}

const QUIET_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

function quietFor(task: Task, now = Date.now()): string | null {
  const pullRequests = task.pullRequests ?? [];
  const latestChange = Math.max(
    Date.parse(task.updatedAt),
    task.pullRequestsChangedAt ? Date.parse(task.pullRequestsChangedAt) : 0,
    ...pullRequests.map((pr) => Date.parse(pr.updatedAt)),
  );
  const elapsed = now - latestChange;
  if (!Number.isFinite(latestChange) || elapsed < QUIET_AFTER_MS) return null;
  const days = Math.floor(elapsed / (24 * 60 * 60 * 1000));
  if (days < 7) return `Quiet for ${days} days`;
  const weeks = Math.floor(days / 7);
  return `Quiet for ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
}

function pullRequestWait(task: Task): string {
  const linked = task.pullRequests ?? [];
  const open = linked.filter((pr) => pr.status === 'OPEN');
  if (!open.length) {
    if (!linked.length) return 'Waiting for a pull request';
    const merged = linked.filter((pr) => pr.status === 'MERGED').length;
    if (linked.length === 1) return merged ? 'Pull request merged' : 'Pull request closed';
    const closed = linked.length - merged;
    return [
      'Pull requests',
      [merged && `${merged} merged`, closed && `${closed} closed`].filter(Boolean).join(' · '),
    ].join(' · ');
  }
  const review = open.some((pr) => pr.reviewStatus === ReviewStatus.ChangesRequested)
    ? 'changes requested'
    : open.some((pr) => pr.reviewStatus === ReviewStatus.None)
      ? 'review pending'
      : open.some((pr) => pr.reviewStatus === ReviewStatus.Commented)
        ? 'review comments'
        : 'review approved';
  const checks = open.map((pr) => pr.checkStatus);
  const ci = checks.some(
    (status) =>
      status === CheckStatus.Failure ||
      status === CheckStatus.TimedOut ||
      status === CheckStatus.ActionRequired,
  )
    ? 'CI failing'
    : checks.some((status) => status === CheckStatus.InProgress)
      ? 'CI running'
      : checks.some((status) => status === CheckStatus.Pending || status == null)
        ? 'CI pending'
        : checks.includes(CheckStatus.Cancelled)
          ? 'CI cancelled'
          : checks.includes(CheckStatus.Neutral)
            ? 'CI neutral'
            : checks.every((status) => status === CheckStatus.Success)
              ? 'CI passing'
              : 'CI status unavailable';
  return `Pull request ${review} · ${ci}`;
}

function linkToDecision(
  decision: Decision,
  navigate: ReturnType<typeof useNavigation>['navigate'],
) {
  navigate({ view: 'decision', id: decision.id, displayId: decision.displayId });
}

function UndoAnswer({
  id,
  answeredAt,
  onUndo,
}: {
  id: string;
  answeredAt: string;
  onUndo: () => void;
}) {
  const { data, refetch } = useDecision(id);
  const { undoDecision } = useUndoDecision();
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState(false);
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false);
  const current = data?.decision;
  if (current?.status !== DecisionStatus.Answered || current.answeredAt !== answeredAt) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <p role="status" className="text-body-sm text-fg-muted">
        {confirmAcknowledged
          ? 'The asker has already acknowledged this answer.'
          : 'Recommended answer recorded.'}
      </p>
      <Button
        variant="quiet"
        disabled={undoing}
        onClick={async () => {
          setUndoing(true);
          const result = await undoDecision(id, {
            answeredAt,
            allowAcknowledged: confirmAcknowledged,
          });
          setUndoing(false);
          if (!result.error) {
            onUndo();
          } else if (
            result.error.graphQLErrors.some(
              (error) => error.extensions.code === 'ANSWER_ACKNOWLEDGED',
            )
          ) {
            setConfirmAcknowledged(true);
            setError(false);
          } else {
            setError(true);
            refetch({ requestPolicy: 'network-only' });
          }
        }}
      >
        {undoing ? 'Undoing…' : confirmAcknowledged ? 'Undo acknowledged answer' : 'Undo answer'}
      </Button>
      {error && (
        <p role="alert" className="text-body-sm text-error">
          Could not reopen this decision. Try again.
        </p>
      )}
    </div>
  );
}

export function TaskStatusBand(props: TaskStatusBandProps) {
  return <TaskStatusBandContent key={props.task.id} {...props} />;
}

function TaskStatusBandContent(props: TaskStatusBandProps) {
  const [answer, setAnswer] = useState<{ id: string; answeredAt: string } | null>(null);
  if (props.task.status === TaskStatus.Done || props.task.status === TaskStatus.Cancelled)
    return null;
  return (
    <>
      <CurrentTaskStatus {...props} onAnswer={setAnswer} />
      {answer && (
        <UndoAnswer
          key={`${answer.id}:${answer.answeredAt}`}
          {...answer}
          onUndo={() => {
            setAnswer(null);
            props.onMutate();
          }}
        />
      )}
    </>
  );
}

function CurrentTaskStatus({
  task,
  meId,
  projectDirectory,
  directoryLoading,
  onMutate,
  onAnswer,
}: TaskStatusBandProps & { onAnswer: (answer: { id: string; answeredAt: string }) => void }) {
  const platform = usePlatform();
  const { navigate } = useNavigation();
  const { answerDecision } = useAnswerDecision();
  const [answerError, setAnswerError] = useState<string | null>(null);
  const controls = useTaskHeaderControls();
  const { launching } = useTaskLaunching();
  const startAction = useTaskStartAction();
  const matchingControls = controls?.taskId === task.id ? controls : null;

  const openDecisions = task.blockingDecisions.filter(
    (decision) => decision.status === DecisionStatus.Open && stillBlocks(decision, task.id),
  );
  const ownDecision = openDecisions.find((decision) => decision.decider.id === meId);
  if (ownDecision) {
    const recommendation = (ownDecision.options ?? []).find(
      (option) => option.key === ownDecision.recommendedOption,
    );
    const openFirst = decisionRequiresOpening(ownDecision.activeBlockedTaskCount);
    const open = () => linkToDecision(ownDecision, navigate);
    const answerRecommended = async () => {
      if (!recommendation || openFirst) return;
      setAnswerError(null);
      const result = await answerDecision(ownDecision.id, {
        chosenOption: recommendation.key,
        quickAnswer: true,
        ifUpdatedAt: ownDecision.updatedAt,
      });
      if (quickAnswerRequiresReview(result?.error)) {
        open();
        return;
      }
      if (result?.error) {
        setAnswerError('Could not record this answer. Review the options and try again.');
        onMutate();
        return;
      }
      const answeredAt = result.data?.answerDecision.answeredAt;
      if (answeredAt) onAnswer({ id: ownDecision.id, answeredAt });
      onMutate();
    };
    return (
      <div className="mt-4">
        <StateBand
          tone="waiting"
          label="Waiting on you"
          primaryAction={
            openFirst
              ? { label: 'Open decision', onClick: open }
              : recommendation
                ? { label: recommendation.title, onClick: () => void answerRecommended() }
                : undefined
          }
          quietAction={openFirst ? undefined : { label: 'Other options', onClick: open }}
        >
          {ownDecision.title || ownDecision.question}
        </StateBand>
        {answerError && (
          <p role="alert" className="mt-2 text-body-sm text-error">
            {answerError}
          </p>
        )}
      </div>
    );
  }

  if (task.isBlocked) {
    const blocker = (task.relationships ?? []).find(
      (relationship) =>
        relationship.displayType === 'BLOCKED_BY' &&
        !relationship.relatedTask.archivedAt &&
        relationship.relatedTask.status !== TaskStatus.Done &&
        relationship.relatedTask.status !== TaskStatus.Cancelled,
    )?.relatedTask;
    const otherDecision = openDecisions[0];
    return (
      <div className="mt-4">
        <StateBand
          tone="neutral"
          label="Blocked by"
          quietAction={
            blocker
              ? {
                  label: blocker.displayId,
                  onClick: () => navigate({ view: 'task', id: blocker.id }),
                }
              : otherDecision
                ? {
                    label: otherDecision.displayId,
                    onClick: () => linkToDecision(otherDecision, navigate),
                  }
                : undefined
          }
        >
          {blocker?.title ??
            (otherDecision
              ? otherDecision.title || otherDecision.question
              : 'A task or decision is blocking this work.')}
        </StateBand>
      </div>
    );
  }

  if (task.status === TaskStatus.InProgress || task.status === TaskStatus.InReview) {
    const quiet = quietFor(task);
    return (
      <div className="mt-4" data-testid="task-status-band">
        <StateBand
          tone="neutral"
          label={task.status === TaskStatus.InReview ? 'In review' : 'Moving'}
        >
          {[pullRequestWait(task), quiet].filter(Boolean).join(' · ')}
        </StateBand>
      </div>
    );
  }

  if (task.status !== TaskStatus.Todo) return null;

  const openProperty = (testId: string) => {
    const button = document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
    button?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    button?.click();
  };
  const startAgent = () => {
    const action = startAction?.current;
    if (action?.taskId === task.id) action.invoke();
  };
  const isDesktop = platform.kind === 'electron';
  const active = !!matchingControls?.activeSession;
  const action =
    !isDesktop || active
      ? undefined
      : launching
        ? { label: 'Starting agent…', disabled: true, onClick: startAgent }
        : !task.projectId
          ? { label: 'Choose project', onClick: () => openProperty('project-chip') }
          : !projectDirectory
            ? {
                label: 'Choose project folder',
                disabled: directoryLoading,
                onClick: () => openProperty('set-project-directory'),
              }
            : {
                label: matchingControls?.errorSession ? 'Restart agent' : 'Start agent',
                disabled: directoryLoading || !matchingControls,
                onClick: startAgent,
              };

  return (
    <div className="mt-4">
      <StateBand
        tone="neutral"
        label={active ? 'Agent active' : launching ? 'Starting' : 'Not started'}
        primaryAction={action}
      >
        {active
          ? 'An agent session is already open.'
          : launching
            ? 'An agent session is opening.'
            : isDesktop && !task.projectId
              ? 'Choose a project before setting its folder.'
              : isDesktop && !projectDirectory
                ? 'Choose a project folder before starting an agent.'
                : 'This task has not started yet.'}
      </StateBand>
    </div>
  );
}
