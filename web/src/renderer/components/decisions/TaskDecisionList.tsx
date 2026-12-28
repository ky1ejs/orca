import { memo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { DecisionStatus, type TaskQuery } from '../../graphql/__generated__/generated.js';
import { stillBlocks } from '../../graphql/decision-cache.js';
import { useNavigation } from '../../navigation/context.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { DecisionStatusBadge } from './DecisionStatusBadge.js';

type TaskBlockingDecision = NonNullable<TaskQuery['task']>['blockingDecisions'][number];
type BlockingDecision = Pick<
  TaskBlockingDecision,
  'id' | 'displayId' | 'question' | 'title' | 'status' | 'decider'
>;

/** The decisions a task waits on. The task page keeps the section heading when there are none. */
export const TaskDecisionList = memo(function TaskDecisionList({
  decisions,
  taskId,
}: {
  decisions: TaskBlockingDecision[];
  taskId: string;
}) {
  // A decision that no longer blocks this task stays cached on it until the
  // task is fetched again; its own latest data says it has moved on.
  return (
    <BlockingDecisionList
      decisions={decisions.filter((decision) => stillBlocks(decision, taskId))}
      target="task"
    />
  );
});

export function BlockingDecisionList({
  decisions,
  target,
}: {
  decisions: readonly BlockingDecision[];
  target: 'task' | 'project';
}) {
  const { navigate } = useNavigation();
  if (decisions.length === 0 && target === 'project') return null;
  const open = decisions.filter((decision) => decision.status === DecisionStatus.Open).length;

  return (
    <section aria-labelledby={`${target}-decisions-heading`} data-testid={`${target}-decisions`}>
      <SectionHeading id={`${target}-decisions-heading`} title="Decisions" count={open} />
      {decisions.length === 0 && <p className="text-body-sm text-fg-muted">No decisions.</p>}
      <div className="space-y-1.5">
        {decisions.map((decision) => (
          <button
            key={decision.id}
            type="button"
            onClick={() =>
              navigate({ view: 'decision', id: decision.id, displayId: decision.displayId })
            }
            className={`group w-full text-left flex items-center gap-2 px-3 py-2 bg-surface-raised border border-edge-subtle rounded-md transition-colors touch:min-h-11 hover:bg-surface-hover/40 hover:border-edge ${target === 'project' ? 'max-md:flex-wrap' : 'flex-wrap'}`}
          >
            <span className="text-fg-muted font-mono text-code flex-shrink-0">
              {decision.displayId}
            </span>
            <span
              className={`text-fg text-body-sm ${target === 'project' ? 'md:truncate max-md:order-last max-md:basis-full max-md:[overflow-wrap:anywhere]' : 'order-last basis-full whitespace-normal [overflow-wrap:anywhere]'}`}
            >
              {decision.title ?? decision.question}
            </span>
            <div className="flex-1" />
            {decision.status === DecisionStatus.Open && (
              <span className="min-w-0 max-w-[45%] truncate text-label-sm text-fg-faint">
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
}
