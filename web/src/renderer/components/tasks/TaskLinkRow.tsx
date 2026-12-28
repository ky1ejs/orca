import { X, ArrowUpRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { TaskStatus } from '../../graphql/__generated__/generated.js';
import { BlockedTag } from './BlockedTag.js';
import { TaskStatusBadge } from './TaskStatusBadge.js';
import { useNavigation } from '../../navigation/context.js';

interface TaskLinkRowProps {
  task: { id: string; displayId: string; title: string; status: TaskStatus; isBlocked: boolean };
  /** Give the title its own wrapping line at every width. */
  fullTitle?: boolean;
  /** Selects the linked task’s workspace before navigating. */
  onBeforeOpen?: () => void;
  /** Left out for a row with no remove button. */
  onRemove?: () => void;
  removeDisabled?: boolean;
  /** Tooltip on the remove button. */
  removeTitle?: string;
  /** Accessible name of the remove button. */
  removeLabel?: string;
}

/**
 * A linked task: opens it on click, with a remove button on hover when it can
 * be removed. On a phone the title goes on a second line of its own, because
 * the ID, Blocked tag and status fill the first.
 */
export function TaskLinkRow({
  task,
  fullTitle = false,
  onBeforeOpen,
  onRemove,
  removeDisabled,
  removeTitle,
  removeLabel,
}: TaskLinkRowProps) {
  const { navigate } = useNavigation();
  const open = () => {
    onBeforeOpen?.();
    navigate({ view: 'task', id: task.id });
  };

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
      className={`group flex items-center gap-2 px-3 py-2 bg-surface-raised border border-edge-subtle rounded-md cursor-pointer transition-colors hover:bg-surface-hover/40 hover:border-edge touch:min-h-11 ${fullTitle ? 'flex-wrap' : 'max-md:flex-wrap'}`}
    >
      <span className="text-fg-muted font-mono text-code flex-shrink-0">{task.displayId}</span>
      <span
        className={`min-w-0 text-fg text-body-sm ${fullTitle ? 'order-last basis-full [overflow-wrap:anywhere]' : 'max-md:order-last max-md:basis-full max-md:[overflow-wrap:anywhere] md:truncate'}`}
      >
        {task.title}
      </span>
      <div className="flex-1" />
      {task.isBlocked && <BlockedTag className="text-label-sm" />}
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
          className="reveal-on-hover tap-target p-1 text-fg-faint hover:text-error hover:bg-error-muted/40 rounded transition-all"
          title={removeTitle}
          aria-label={removeLabel}
        >
          <X className={iconSize.xs} />
        </button>
      )}
    </div>
  );
}
