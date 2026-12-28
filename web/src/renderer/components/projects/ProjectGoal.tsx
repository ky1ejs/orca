import { useState } from 'react';
import {
  DecisionStatus,
  PullRequestStatus,
  TaskRelationshipDisplayType,
  TaskStatus,
  type ProjectGoalDecisionFragment,
  type ProjectGoalQuery,
  type ProjectQuery,
} from '../../graphql/__generated__/generated.js';
import { useAnswerDecision } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { isTerminalStatus } from '../../utils/task-status.js';
import { TaskTableInlineCreate } from '../tasks/TaskTableInlineCreate.js';
import { Button } from '../ui/Button.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { StageBar } from '../ui/StageBar.js';
import { StateBand } from '../ui/StateBand.js';

type Project = NonNullable<ProjectQuery['project']>;
type Task = Project['tasks'][number];
type GoalDetails = NonNullable<ProjectGoalQuery['project']>;
type TaskDetails = GoalDetails['tasks'][number];
type PullRequest = TaskDetails['pullRequests'][number];
const STAGES = ['Writing', 'In review', 'Merged'] as const;
const DONE_PAGE_SIZE = 5;
const OPEN_FIRST_COUNT = 5;

function inFlight(task: Task) {
  return task.status === TaskStatus.InProgress || task.status === TaskStatus.InReview;
}

function active(task: { status: TaskStatus; archivedAt?: string | null }) {
  return !task.archivedAt && !isTerminalStatus(task.status);
}

function isYours(decision: ProjectGoalDecisionFragment, meId: string | undefined) {
  return decision.status === DecisionStatus.Open && decision.decider.id === meId;
}

function taskDecisions(task: Task, details: TaskDetails | undefined) {
  return (details?.blockingDecisions ?? []).filter(
    ({ blockedTasks, status }) =>
      status === DecisionStatus.Open && blockedTasks.some(({ id }) => id === task.id),
  );
}

function representativePR(details: TaskDetails | undefined): PullRequest | undefined {
  const requests = details?.pullRequests ?? [];
  return (
    requests.find(({ status }) => status === PullRequestStatus.Open) ??
    requests.find(({ status }) => status === PullRequestStatus.Merged) ??
    requests[0]
  );
}

function stage(task: Task, details: TaskDetails | undefined, pr: PullRequest | undefined) {
  const loopStage = details?.metadata.find(({ key }) => key === 'loop.stage')?.value;
  if (pr?.status === PullRequestStatus.Merged || loopStage === 'merged') return 2;
  if (
    task.status === TaskStatus.InReview ||
    loopStage === 'in review' ||
    loopStage === 'actioning review' ||
    (pr?.status === PullRequestStatus.Open && !pr.draft)
  )
    return 1;
  return 0;
}

function ProjectBlocker({ decision }: { decision: ProjectGoalDecisionFragment }) {
  const { navigate } = useNavigation();
  const { answerDecision, fetching } = useAnswerDecision();
  const [error, setError] = useState<string>();
  const recommendation = decision.options.find(({ key }) => key === decision.recommendedOption);
  const affected = new Set([
    ...decision.blockedTasks.filter(active).map(({ id }) => id),
    ...decision.blockedProjects.flatMap(({ tasks }) => tasks.filter(active).map(({ id }) => id)),
  ]);
  const openFirst = affected.size >= OPEN_FIRST_COUNT;
  const open = () => navigate({ view: 'decision', id: decision.id, displayId: decision.displayId });

  async function answer(key: string) {
    const result = await answerDecision(decision.id, {
      chosenOption: key,
      ifUpdatedAt: decision.updatedAt,
    });
    setError(result.error ? graphQLErrorMessage(result.error) : undefined);
  }

  return (
    <li>
      <StateBand
        tone="waiting"
        label={decision.title ?? decision.question}
        primaryAction={
          recommendation
            ? {
                label: fetching ? 'Answering…' : recommendation.title,
                onClick: openFirst
                  ? open
                  : () => {
                      void answer(recommendation.key);
                    },
                disabled: fetching,
              }
            : { label: 'Open decision', onClick: open }
        }
        quietAction={
          recommendation
            ? {
                label: openFirst ? 'Review before answering' : 'Other options',
                onClick: open,
              }
            : undefined
        }
      >
        {decision.recommendationReason ||
          decision.background ||
          (decision.title && decision.title !== decision.question
            ? decision.question
            : affected.size > 0
              ? `${affected.size} ${affected.size === 1 ? 'task waits' : 'tasks wait'} for your answer`
              : 'The project waits for your answer')}
      </StateBand>
      {error && (
        <p role="alert" className="mt-2 text-body text-error">
          {error}
        </p>
      )}
    </li>
  );
}

export function ProjectGoal({
  project,
  details,
  meId,
  checks,
  onTaskClick,
}: {
  project: Project;
  details: GoalDetails;
  meId: string | undefined;
  checks: React.ReactNode;
  onTaskClick: (task: Task) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE_SIZE);
  const taskDetails = new Map(details.tasks.map((task) => [task.id, task]));
  const decisions = new Map(
    details.blockingDecisions
      .filter(
        (decision) =>
          isYours(decision, meId) && decision.blockedProjects.some(({ id }) => id === project.id),
      )
      .map((decision) => [decision.id, decision]),
  );
  const waiting = new Set<string>();

  const flight = project.tasks.filter(inFlight);
  const upcoming = project.tasks.filter(
    (task) => !inFlight(task) && !isTerminalStatus(task.status),
  );
  const finishedAt = (task: Task) => {
    const transition = taskDetails
      .get(task.id)
      ?.activity?.edges.find(({ node }) =>
        node.changes.some(({ field, newValue }) => field === 'status' && newValue === task.status),
      );
    return Date.parse(transition?.node.createdAt ?? task.updatedAt);
  };
  const done = project.tasks
    .filter((task) => isTerminalStatus(task.status))
    .sort((a, b) => finishedAt(b) - finishedAt(a) || a.id.localeCompare(b.id));

  for (const task of [...flight, ...upcoming]) {
    for (const decision of taskDecisions(task, taskDetails.get(task.id))) {
      if (isYours(decision, meId)) {
        decisions.set(decision.id, decision);
        waiting.add(task.id);
      }
    }
  }

  const segments = [
    { label: 'done', count: done.length, bar: 'bg-fg-secondary', text: 'text-fg' },
    {
      label: 'moving',
      count: flight.filter(({ id }) => !waiting.has(id)).length,
      bar: 'bg-info',
      text: 'text-info',
    },
    { label: 'waiting on you', count: waiting.size, bar: 'bg-permission', text: 'text-permission' },
    {
      label: 'to come',
      count: upcoming.filter(({ id }) => !waiting.has(id)).length,
      bar: 'bg-edge',
      text: 'text-fg',
    },
  ];

  function taskButton(task: Task) {
    return (
      <Button
        variant="quiet"
        className="!h-auto min-h-8 !place-items-start !px-0 text-left text-body break-words"
        onClick={() => onTaskClick(task)}
      >
        <span className="min-w-0 break-words">{task.title}</span>
      </Button>
    );
  }

  function prLink(pr: PullRequest) {
    return (
      <a
        href={pr.url}
        target="_blank"
        rel="noreferrer"
        className="focus-ring shrink-0 rounded-sm font-mono text-code text-fg-secondary hover:underline"
      >
        #{pr.number}
      </a>
    );
  }

  return (
    <div className="space-y-8">
      <section aria-label="Task progress">
        <div
          aria-hidden="true"
          className={`flex h-2.5 gap-1 ${project.tasks.length === 0 ? 'rounded-xs bg-edge' : ''}`}
        >
          {segments
            .filter(({ count }) => count > 0)
            .map(({ label, count, bar }) => (
              <span key={label} className={`rounded-xs ${bar}`} style={{ flex: count }} />
            ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-label-sm text-fg-secondary">
          {segments.map(({ label, count, text }) => (
            <li key={label}>
              <strong className={text}>{count}</strong> {label}
            </li>
          ))}
        </ul>
      </section>

      {decisions.size > 0 && (
        <ul aria-label="Decisions waiting on you" className="space-y-2">
          {[...decisions.values()].map((decision) => (
            <ProjectBlocker key={decision.id} decision={decision} />
          ))}
        </ul>
      )}

      {checks}

      <section aria-labelledby="project-in-flight">
        <SectionHeading id="project-in-flight" title="In flight" />
        {flight.length ? (
          <ul>
            {flight.map((task) => {
              const detail = taskDetails.get(task.id);
              const pr = representativePR(detail);
              return (
                <li
                  key={task.id}
                  className="grid items-center gap-2 border-b border-edge-subtle py-2 md:grid-cols-[minmax(0,1fr)_minmax(0,16.5rem)_3.5rem] md:gap-4"
                >
                  <div className="min-w-0">{taskButton(task)}</div>
                  <StageBar
                    stages={STAGES}
                    current={stage(task, detail, pr)}
                    waiting={waiting.has(task.id)}
                  />
                  {pr ? prLink(pr) : <span className="text-label-sm text-fg-muted">No PR</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-body text-fg-muted">No tasks in flight</p>
        )}
      </section>

      <div className="grid gap-8 md:grid-cols-2 md:gap-10">
        <section aria-labelledby="project-upcoming">
          <SectionHeading
            id="project-upcoming"
            title="To come"
            action={
              !creating && (
                <Button size="sm" variant="quiet" onClick={() => setCreating(true)}>
                  Add task
                </Button>
              )
            }
          />
          {creating && (
            <TaskTableInlineCreate
              projectId={project.id}
              status={TaskStatus.Todo}
              onClose={() => setCreating(false)}
            />
          )}
          {upcoming.length ? (
            <ul>
              {upcoming.map((task) => {
                const detail = taskDetails.get(task.id);
                const blockers = [
                  ...(detail?.relationships ?? [])
                    .filter(
                      ({ displayType, relatedTask }) =>
                        displayType === TaskRelationshipDisplayType.BlockedBy &&
                        active(relatedTask),
                    )
                    .map(({ relatedTask }) => relatedTask.displayId),
                  ...taskDecisions(task, detail).map(({ displayId }) => displayId),
                ];
                return (
                  <li key={task.id} className="border-b border-edge-subtle py-2">
                    {taskButton(task)}
                    <p className="break-words text-label-sm text-fg-muted">
                      {task.displayId}
                      {blockers.length > 0 && ` · Waiting for ${blockers.join(', ')}`}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-body text-fg-muted">No upcoming tasks</p>
          )}
        </section>
        <section aria-labelledby="project-done">
          <SectionHeading id="project-done" title="Done" />
          {done.length ? (
            <ul>
              {done.slice(0, doneLimit).map((task) => {
                const pr = representativePR(taskDetails.get(task.id));
                return (
                  <li
                    key={task.id}
                    className="flex items-baseline gap-3 border-b border-edge-subtle py-1"
                  >
                    {pr ? (
                      prLink(pr)
                    ) : (
                      <span className="shrink-0 font-mono text-code text-fg-muted">
                        {task.displayId}
                      </span>
                    )}
                    <div className="min-w-0">{taskButton(task)}</div>
                    {task.status === TaskStatus.Cancelled && (
                      <span className="text-label-sm text-fg-muted">Cancelled</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-body text-fg-muted">No finished tasks</p>
          )}
          {done.length > doneLimit && (
            <Button
              variant="quiet"
              className="mt-2"
              onClick={() => setDoneLimit(doneLimit + DONE_PAGE_SIZE)}
            >
              Show {Math.min(DONE_PAGE_SIZE, done.length - doneLimit)} more
            </Button>
          )}
        </section>
      </div>
    </div>
  );
}
