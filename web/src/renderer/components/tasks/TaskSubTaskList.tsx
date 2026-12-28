import { useState, memo } from 'react';
import { useClient } from 'urql';
import { Plus, ListTree, LoaderCircle } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { TaskQuery } from '../../graphql/__generated__/generated.js';
import { TaskSectionHeading } from './TaskSectionHeading.js';
import { TaskLinkRow } from './TaskLinkRow.js';
import { useCreateTask, useUpdateTask } from '../../hooks/useGraphQL.js';
import { isTerminalStatus } from '../../utils/task-status.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { lookupTaskByDisplayId } from '../../utils/lookup-task.js';

type SubTask = NonNullable<TaskQuery['task']>['subTasks'][number];

type AddMode = 'new' | 'existing';

interface TaskSubTaskListProps {
  subTasks: SubTask[];
  taskId: string;
  workspaceId: string;
  /** The parent's project. New sub-tasks start in it. */
  projectId: string | null;
  onMutate?: () => void;
}

export const TaskSubTaskList = memo(function TaskSubTaskList({
  subTasks,
  taskId,
  workspaceId,
  projectId,
  onMutate,
}: TaskSubTaskListProps) {
  const client = useClient();
  const { createTask } = useCreateTask();
  const { updateTask } = useUpdateTask();
  const [showForm, setShowForm] = useState(false);
  const [mode, setMode] = useState<AddMode>('new');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const closedCount = subTasks.filter((t) => isTerminalStatus(t.status)).length;

  const addNew = async (title: string): Promise<string | null> => {
    const result = await createTask({ title, workspaceId, projectId, parentId: taskId });
    return result.error ? graphQLErrorMessage(result.error) : null;
  };

  const addExisting = async (typed: string): Promise<string | null> => {
    const lookup = await lookupTaskByDisplayId(client, typed, workspaceId);
    if ('error' in lookup) return lookup.error;
    const { task } = lookup;
    if (task.parentId === taskId) return `${task.displayId} is already a sub-task of this task`;
    const result = await updateTask(task.id, { parentId: taskId });
    return result.error ? graphQLErrorMessage(result.error) : null;
  };

  const handleAdd = async () => {
    const trimmed = value.trim();
    if (!trimmed || saving) return;
    if (!workspaceId) {
      setError('No workspace selected');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const failure = mode === 'new' ? await addNew(trimmed) : await addExisting(trimmed);
      if (failure) {
        setError(failure);
        return;
      }
      setValue('');
      // Keep the form open after a new sub-task, so several can be typed in a row.
      if (mode === 'existing') setShowForm(false);
      onMutate?.();
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (subTaskId: string) => {
    setError(null);
    setRemovingId(subTaskId);
    try {
      const result = await updateTask(subTaskId, { parentId: null });
      if (result.error) {
        setError(graphQLErrorMessage(result.error));
        return;
      }
      onMutate?.();
    } finally {
      setRemovingId(null);
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setValue('');
    setMode('new');
    setError(null);
  };

  const openForm = () => {
    setError(null);
    setShowForm(true);
  };

  return (
    <section data-testid="sub-task-list">
      <TaskSectionHeading
        title="Sub-tasks"
        count={subTasks.length}
        action={
          !showForm && (
            <button
              type="button"
              onClick={openForm}
              className="inline-flex items-center gap-1 text-fg-muted hover:text-fg text-label-md px-2 py-1 rounded-md hover:bg-surface-hover transition-colors"
            >
              <Plus className={iconSize.xs} />
              Add sub-task
            </button>
          )
        }
      />
      {subTasks.length > 0 && (
        <>
          <div className="flex items-center gap-2 mb-2" data-testid="sub-task-progress">
            <div
              className="h-1 flex-1 bg-surface-inset rounded-full overflow-hidden"
              role="progressbar"
              aria-label="Sub-tasks closed"
              aria-valuemin={0}
              aria-valuemax={subTasks.length}
              aria-valuenow={closedCount}
            >
              <div
                className="h-full bg-success transition-all"
                style={{ width: `${(closedCount / subTasks.length) * 100}%` }}
              />
            </div>
            <span className="text-fg-faint text-label-sm flex-shrink-0">
              {closedCount} of {subTasks.length} closed
            </span>
          </div>
          <div className="space-y-1">
            {subTasks.map((subTask) => (
              <TaskLinkRow
                key={subTask.id}
                task={subTask}
                onRemove={() => handleRemove(subTask.id)}
                removeDisabled={removingId === subTask.id}
                removeTitle="Remove from sub-tasks (keeps the task)"
                removeLabel={`Remove ${subTask.displayId} from sub-tasks`}
              />
            ))}
          </div>
        </>
      )}
      {showForm ? (
        <div className="mt-3 flex items-center gap-2">
          <ListTree className={`${iconSize.sm} text-fg-faint flex-shrink-0`} />
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as AddMode)}
            aria-label="Sub-task source"
            className="px-2 py-1.5 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm focus:outline-none focus:border-accent"
          >
            <option value="new">New task</option>
            <option value="existing">Existing task</option>
          </select>
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAdd();
              if (e.key === 'Escape') handleCancel();
            }}
            placeholder={mode === 'new' ? 'Sub-task title' : 'WORKSPACE-123'}
            aria-label={mode === 'new' ? 'Sub-task title' : 'Existing task ID'}
            className="flex-1 px-3 py-1.5 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm placeholder-fg-faint focus:outline-none focus:border-accent"
            autoFocus
          />
          <button
            onClick={handleAdd}
            disabled={saving || !value.trim()}
            className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1"
          >
            {saving && <LoaderCircle className={`${iconSize.xs} animate-spin`} />}
            Add
          </button>
          <button
            onClick={handleCancel}
            className="px-3 py-1.5 bg-surface-hover hover:bg-surface-overlay text-fg text-label-md rounded-md transition-colors"
          >
            {mode === 'new' && subTasks.length > 0 ? 'Done' : 'Cancel'}
          </button>
        </div>
      ) : subTasks.length === 0 ? (
        <button
          type="button"
          onClick={openForm}
          className="w-full mt-1 px-4 py-3 border border-dashed border-edge-subtle rounded-md text-fg-faint hover:text-fg-muted hover:border-edge text-label-md transition-colors inline-flex items-center justify-center gap-1.5"
        >
          <Plus className={iconSize.xs} />
          Add Sub-task
        </button>
      ) : null}
      {error && <p className="text-error text-label-sm mt-2">{error}</p>}
    </section>
  );
});
