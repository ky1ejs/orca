import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { TaskPriority, type TaskStatus } from '../../graphql/__generated__/generated.js';
import { StatusIcon } from '../shared/StatusIcon.js';
import { PriorityIcon } from '../shared/PriorityIcon.js';
import { formatRelativeDate } from '../../utils/formatRelativeDate.js';
import { PullRequestIndicator } from './PullRequestIndicator.js';
import { BlockedTag } from './BlockedTag.js';
import { TaskBranchBadge } from './TaskBranchBadge.js';
import {
  STATUS_ORDER,
  STATUS_LABELS,
  DEFAULT_COLLAPSED_STATUSES,
  groupTasksByStatus,
} from '../../utils/task-status.js';

export interface TaskGridTask {
  id: string;
  displayId: string;
  title: string;
  status: TaskStatus;
  isBlocked: boolean;
  priority: TaskPriority;
  assignee?: { id: string; name: string } | null;
  labels: { id: string; name: string; color: string }[];
  pullRequestCount?: number;
  /** Set only for a list that spans projects, such as My Tasks. */
  projectName?: string;
  updatedAt?: string;
}

interface TaskGridProps<T extends TaskGridTask> {
  tasks: T[];
  /** The grid's accessible name. */
  label: string;
  onOpen: (task: T) => void;
  /** Show each task's assignee. Off for a list of the viewer's own tasks. */
  showAssignee?: boolean;
  /** Shown at the top of a status group, such as a form for a new task. */
  renderGroupStart?: (status: TaskStatus) => ReactNode;
  /** Gives each group header an add button that calls this. */
  onAddToGroup?: (status: TaskStatus) => void;
}

/**
 * Tasks grouped by status, with collapsible groups and j/k/arrow keys, Enter
 * and Escape. A row is one dense line from the md breakpoint up, and on a
 * phone two lines: the status and the title (up to two lines), then the ID,
 * priority, labels and the rest. The grid reaches the screen's edges on a
 * phone, so its page should have 1rem (px-4) of side padding there.
 */
export function TaskGrid<T extends TaskGridTask>({
  tasks,
  label,
  onOpen,
  showAssignee = true,
  renderGroupStart,
  onAddToGroup,
}: TaskGridProps<T>) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(DEFAULT_COLLAPSED_STATUSES);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const gridRef = useRef<HTMLDivElement>(null);

  const grouped = useMemo(() => groupTasksByStatus(tasks), [tasks]);
  // The rows that keyboard navigation moves through, in the order shown.
  const visibleTasks = useMemo(
    () => STATUS_ORDER.flatMap((status) => (collapsed[status] ? [] : grouped[status])),
    [grouped, collapsed],
  );
  const focusedTaskId = visibleTasks[focusedIndex]?.id ?? null;

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // Only when the grid itself has focus: a key in a field or on a button
      // inside it, such as a group's add button, belongs to that element.
      if (e.target !== e.currentTarget) return;
      if (visibleTasks.length === 0) return;

      switch (e.key) {
        case 'ArrowDown':
        case 'j':
          e.preventDefault();
          setFocusedIndex((prev) => Math.min(prev + 1, visibleTasks.length - 1));
          break;
        case 'ArrowUp':
        case 'k':
          e.preventDefault();
          setFocusedIndex((prev) => Math.max(prev - 1, 0));
          break;
        case 'Enter': {
          e.preventDefault();
          const task = visibleTasks[focusedIndex];
          if (task) onOpen(task);
          break;
        }
        case 'Escape':
          e.preventDefault();
          setFocusedIndex(-1);
          gridRef.current?.blur();
          break;
      }
    },
    [visibleTasks, focusedIndex, onOpen],
  );

  const handleFocus = () => {
    if (focusedIndex === -1 && visibleTasks.length > 0) setFocusedIndex(0);
  };

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label={label}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
      className="outline-none max-md:-mx-4"
    >
      {STATUS_ORDER.map((status) => {
        const isCollapsed = !!collapsed[status];
        return (
          <div key={status}>
            <div
              role="row"
              aria-expanded={!isCollapsed}
              className="group flex items-center h-9 touch:h-11 px-3 max-md:px-4 bg-surface-raised/50 cursor-pointer select-none"
              onClick={() => setCollapsed((prev) => ({ ...prev, [status]: !prev[status] }))}
            >
              <ChevronRight
                className={`${iconSize.xs} text-fg-faint mr-2 transition-transform duration-150 ${
                  isCollapsed ? '' : 'rotate-90'
                }`}
              />
              <StatusIcon status={status} className={`${iconSize.sm} mr-2`} />
              <span className="text-fg-muted text-body-sm font-medium">
                {STATUS_LABELS[status]}
              </span>
              <span className="text-fg-faint text-code-sm font-mono ml-2">
                {grouped[status].length}
              </span>
              <div className="flex-1" />
              {onAddToGroup && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddToGroup(status);
                  }}
                  className="reveal-on-hover tap-target text-fg-faint hover:text-fg-muted text-body-sm transition-opacity"
                  aria-label={`Add task to ${STATUS_LABELS[status]}`}
                >
                  <Plus className={iconSize.sm} />
                </button>
              )}
            </div>

            {/* Collapses by animating grid-template-rows. */}
            <div
              className="grid transition-[grid-template-rows] duration-150 ease-in-out"
              style={{ gridTemplateRows: isCollapsed ? '0fr' : '1fr' }}
            >
              <div className="overflow-hidden">
                {renderGroupStart?.(status)}
                {grouped[status].map((task) => (
                  <TaskGridRow
                    key={task.id}
                    task={task}
                    isFocused={task.id === focusedTaskId}
                    showAssignee={showAssignee}
                    onClick={() => onOpen(task)}
                  />
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface TaskGridRowProps {
  task: TaskGridTask;
  isFocused: boolean;
  showAssignee: boolean;
  onClick: () => void;
}

/**
 * One element tree for both layouts. On a phone the row is a two-column grid:
 * the status, then the title, with the details on a second line under the
 * title. From md up the details' wrapper is display: contents, so its cells
 * join the row's single flex line, and `md:order-*` puts every cell in the
 * desktop order: priority, status, ID, title, labels, then the rest at the
 * right.
 */
function TaskGridRow({ task, isFocused, showAssignee, onClick }: TaskGridRowProps) {
  return (
    <div
      role="row"
      aria-selected={isFocused}
      className={`grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-2.5 max-md:border-b max-md:border-b-edge-subtle md:flex md:items-center md:h-10 md:touch:h-12 md:px-3 md:py-0 md:gap-2 cursor-pointer transition-colors duration-75 border-l-2 ${
        isFocused
          ? 'bg-surface-overlay/30 border-l-fg'
          : 'border-l-transparent hover:bg-surface-overlay/50'
      }`}
      onClick={onClick}
    >
      <div role="gridcell" className="w-4 flex-shrink-0 max-md:pt-0.5 md:order-2">
        <StatusIcon status={task.status} className={iconSize.sm} />
      </div>
      <div
        role="gridcell"
        className="min-w-0 text-fg text-body-sm max-md:line-clamp-2 max-md:break-words md:truncate md:order-4"
      >
        {task.isBlocked && <BlockedTag className="mr-2" />}
        {task.title}
      </div>

      {/* The second line on a phone. */}
      <div className="col-start-2 flex items-center gap-2 min-w-0 text-label-sm text-fg-faint md:contents">
        {/* No priority draws nothing, which on a phone would leave a gap. */}
        <div
          role="gridcell"
          className={`w-4 flex-shrink-0 md:order-1 ${task.priority === TaskPriority.None ? 'max-md:hidden' : ''}`}
        >
          <PriorityIcon priority={task.priority} className={iconSize.sm} />
        </div>
        <div role="gridcell" className="text-code-sm font-mono flex-shrink-0 md:mr-1 md:order-3">
          {task.displayId}
        </div>
        {task.labels.length > 0 && (
          <div
            role="gridcell"
            className="flex items-center gap-1.5 min-w-0 overflow-hidden md:flex-shrink-0 md:order-5"
          >
            {task.labels.map((label) => (
              <span
                key={label.id}
                className="inline-flex items-center gap-1 min-w-0"
                title={label.name}
              >
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: label.color }}
                />
                {/* A dot alone says nothing without a hover title. */}
                <span className="truncate md:hidden">{label.name}</span>
              </span>
            ))}
          </div>
        )}
        <div className="max-md:hidden md:flex-1 md:order-6" />
        {task.projectName && (
          <div role="gridcell" className="min-w-0 md:flex-shrink-0 md:order-7">
            <span className="block truncate text-label-xs bg-surface-inset rounded px-1.5 py-0.5">
              {task.projectName}
            </span>
          </div>
        )}
        <div role="gridcell" className="flex-shrink-0 empty:hidden md:order-7">
          <TaskBranchBadge taskId={task.id} />
        </div>
        {task.pullRequestCount != null && task.pullRequestCount > 0 && (
          <div role="gridcell" className="flex-shrink-0 md:order-7">
            <PullRequestIndicator count={task.pullRequestCount} />
          </div>
        )}
        {showAssignee && task.assignee && (
          <div
            role="gridcell"
            className="min-w-0 truncate text-fg-muted md:flex-shrink-0 md:max-w-[10rem] md:mr-2 md:order-7"
            title={task.assignee.name}
          >
            {task.assignee.name}
          </div>
        )}
        {task.updatedAt && (
          <div role="gridcell" className="flex-shrink-0 ml-auto md:ml-0 md:order-7">
            {formatRelativeDate(task.updatedAt)}
          </div>
        )}
      </div>
    </div>
  );
}
