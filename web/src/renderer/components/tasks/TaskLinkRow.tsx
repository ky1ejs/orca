import { X, ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { TaskStatus } from '../../graphql/__generated__/generated.js';
import { TaskStatusBadge } from './TaskStatusBadge.js';
import { useNavigation } from '../../navigation/context.js';

interface TaskLinkRowProps {
  task: { id: string; displayId: string; title: string; status: TaskStatus };
  /** Left out for a row with no remove button. */
  onRemove?: () => void;
  removeDisabled?: boolean;
  /** Tooltip on the remove button. */
  removeTitle?: string;
  /** Accessible name of the remove button. */
  removeLabel?: string;
}

/** A linked task: opens it on click, with a remove button on hover when it can be removed. */
export function TaskLinkRow({
  task,
  onRemove,
  removeDisabled,
  removeTitle,
  removeLabel,
}: TaskLinkRowProps) {
  const { navigate } = useNavigation();
  const open = () => navigate({ view: 'task', id: task.id });

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      className="group flex items-center gap-2 px-3 py-2 bg-surface-raised border border-edge-subtle rounded-md cursor-pointer transition-colors hover:bg-surface-hover/40 hover:border-edge"
    >
      <span className="text-fg-muted font-mono text-code flex-shrink-0">{task.displayId}</span>
      <span className="text-fg text-body-sm truncate">{task.title}</span>
      <div className="flex-1" />
      <TaskStatusBadge status={task.status} />
      <ArrowUpRight
        className={`${iconSize.xs} text-fg-faint opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0`}
      />
      {onRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          onKeyDown={(e) => e.stopPropagation()}
          disabled={removeDisabled}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 text-fg-faint hover:text-error hover:bg-error-muted/40 rounded transition-all"
          title={removeTitle}
          aria-label={removeLabel}
        >
          <X className={iconSize.xs} />
        </button>
      )}
    </div>
  );
}
