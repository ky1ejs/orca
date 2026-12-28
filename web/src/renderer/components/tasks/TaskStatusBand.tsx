import { useState } from 'react';
import {
  CheckStatus,
  DecisionStatus,
  ReviewStatus,
  TaskStatus,
  type TaskQuery,
} from '../../graphql/__generated__/generated.js';
import { stillBlocks } from '../../graphql/decision-cache.js';
import { useAnswerDecision, useReopenDecision } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { usePlatform } from '../../platform/usePlatform.js';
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
  const open = (task.pullRequests ?? []).filter((pr) => pr.status === 'OPEN');
  if (!open.length) return 'Waiting for a pull request';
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
        : 'CI passing';
  return `Pull request ${review} · ${ci}`;
}

function linkToDecision(
  decision: Decision,
  navigate: ReturnType<typeof useNavigation>['navigate'],
) {
  navigate({ view: 'decision', id: decision.id, displayId: decision.displayId });
}

export function TaskStatusBand({
  task,
  meId,
  projectDirectory,
  directoryLoading,
  onMutate,
}: TaskStatusBandProps) {
  const platform = usePlatform();
  const { navigate } = useNavigation();
  const { answerDecision } = useAnswerDecision();
  const { reopenDecision } = useReopenDecision();
  const [answered, setAnswered] = useState<Decision | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);

  if (task.status === TaskStatus.Done || task.status === TaskStatus.Cancelled) return null;

  if (answered) {
    return (
      <div className="mt-4" data-testid="task-status-band">
        <StateBand
          tone="neutral"
          label="Answered"
          primaryAction={{
            label: undoing ? 'Undoing…' : 'Undo answer',
            disabled: undoing,
            onClick: async () => {
              setUndoing(true);
              const result = await reopenDecision(answered.id);
              setUndoing(false);
              if (result?.error) {
                setAnswerError('Could not reopen this decision. Try again.');
                return;
              }
              setAnswered(null);
              setAnswerError(null);
              onMutate();
            },
          }}
          quietAction={{
            label: 'Decision details',
            onClick: () => linkToDecision(answered, navigate),
          }}
        >
          Your recommended answer was recorded. You can undo it here.
        </StateBand>
        {answerError && (
          <p role="alert" className="mt-2 text-body-sm text-error">
            {answerError}
          </p>
        )}
      </div>
    );
  }

  const openDecisions = task.blockingDecisions.filter(
    (decision) => decision.status === DecisionStatus.Open && stillBlocks(decision, task.id),
  );
  const ownDecision = openDecisions.find((decision) => decision.decider.id === meId);
  if (ownDecision) {
    const recommendation = (ownDecision.options ?? []).find(
      (option) => option.key === ownDecision.recommendedOption,
    );
    const answerRecommended = async () => {
      if (!recommendation) return;
      setAnswerError(null);
      const result = await answerDecision(ownDecision.id, { chosenOption: recommendation.key });
      if (result?.error) {
        setAnswerError('Could not record this answer. Try again.');
        return;
      }
      setAnswered(ownDecision);
      onMutate();
    };
    return (
      <div className="mt-4">
        <StateBand
          tone="waiting"
          label="Waiting on you"
          primaryAction={
            recommendation
              ? { label: recommendation.title, onClick: () => void answerRecommended() }
              : undefined
          }
          quietAction={{
            label: 'Other options',
            onClick: () => linkToDecision(ownDecision, navigate),
          }}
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

  const chooseDirectory = () => {
    const button = document.querySelector<HTMLButtonElement>(
      '[data-testid="set-project-directory"]',
    );
    button?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    button?.click();
  };
  const startAgent = () => {
    document.querySelector<HTMLButtonElement>('[data-testid="agent-button"]')?.click();
  };

  return (
    <div className="mt-4">
      <StateBand
        tone="neutral"
        label="Not started"
        primaryAction={
          platform.kind !== 'electron'
            ? undefined
            : !projectDirectory
              ? {
                  label: 'Choose project folder',
                  disabled: directoryLoading,
                  onClick: chooseDirectory,
                }
              : { label: 'Start agent', onClick: startAgent }
        }
      >
        {platform.kind === 'electron' && !projectDirectory
          ? 'Choose a project folder before starting an agent.'
          : 'This task has not started yet.'}
      </StateBand>
    </div>
  );
}
