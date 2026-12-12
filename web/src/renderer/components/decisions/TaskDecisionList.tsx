import { memo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { DecisionStatus, type TaskQuery } from '../../graphql/__generated__/generated.js';
import { stillBlocks } from '../../graphql/decision-cache.js';
import { useNavigation } from '../../navigation/context.js';
import { TaskSectionHeading } from '../tasks/TaskSectionHeading.js';
import { DecisionStatusBadge } from './DecisionStatusBadge.js';

type BlockingDecision = NonNullable<TaskQuery['task']>['blockingDecisions'][number];

/** The decisions a task waits on. Shows nothing when there are none. */
export const TaskDecisionList = memo(function TaskDecisionList({
  decisions,
  taskId,
}: {
  decisions: BlockingDecision[];
  taskId: string;
}) {
  const { navigate } = useNavigation();
  // A decision that no longer blocks this task stays cached on it until the
  // task is fetched again; its own latest data says it has moved on.
  const current = decisions.filter((decision) => stillBlocks(decision, taskId));
  if (current.length === 0) return null;
  const open = current.filter((decision) => decision.status === DecisionStatus.Open).length;

  return (
    <section aria-labelledby="task-decisions-heading" data-testid="task-decisions">
      <TaskSectionHeading id="task-decisions-heading" title="Decisions" count={open} />
      <div className="space-y-1.5">
        {current.map((decision) => (
          <button
            key={decision.id}
            type="button"
            onClick={() =>
              navigate({ view: 'decision', id: decision.id, displayId: decision.displayId })
            }
            className="group w-full text-left flex items-center gap-2 px-3 py-2 bg-surface-raised border border-edge-subtle rounded-md transition-colors hover:bg-surface-hover/40 hover:border-edge"
          >
            <span className="text-fg-muted font-mono text-code flex-shrink-0">
              {decision.displayId}
            </span>
            <span className="text-fg text-body-sm truncate">{decision.question}</span>
            <div className="flex-1" />
            {decision.status === DecisionStatus.Open && (
              <span className="text-label-sm text-fg-faint flex-shrink-0">
                {decision.decider.name} decides
              </span>
            )}
            <DecisionStatusBadge status={decision.status} />
            <ArrowUpRight
              className={`${iconSize.xs} text-fg-faint opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0`}
            />
          </button>
        ))}
      </div>
    </section>
  );
});
