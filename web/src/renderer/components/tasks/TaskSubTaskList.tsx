import { useState, memo } from 'react';
import { useClient } from 'urql';
import { Plus } from 'lucide-react';
import type { TaskQuery } from '../../graphql/__generated__/generated.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { TaskLinkRow } from './TaskLinkRow.js';
import { useCreateTask, useUpdateTask } from '../../hooks/useGraphQL.js';
import { isTerminalStatus } from '../../utils/task-status.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { lookupTaskByDisplayId } from '../../utils/lookup-task.js';

type SubTask = NonNullable<TaskQuery['task']>['subTasks'][number];

type AddMode = 'new' | 'existing';

const SUB_TASK_SOURCES = [
  { value: 'new', label: 'New task' },
  { value: 'existing', label: 'Existing task' },
];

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
      <SectionHeading
        title="Sub-tasks"
        count={subTasks.length}
        action={
          !showForm && (
            <Button size="sm" variant="quiet" icon={<Plus />} onClick={openForm}>
              Add sub-task
            </Button>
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
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void handleAdd();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') handleCancel();
          }}
        >
          <Field
            label="Sub-task source"
            type="select"
            options={SUB_TASK_SOURCES}
            value={mode}
            onChange={(value) => setMode(value as AddMode)}
          />
          <Field
            label={mode === 'new' ? 'Sub-task title' : 'Existing task ID'}
            value={value}
            onChange={setValue}
            placeholder={mode === 'new' ? 'Sub-task title' : 'WORKSPACE-123'}
            inputProps={{ autoFocus: true }}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              busy={saving}
              busyLabel="Adding…"
              disabled={!value.trim()}
            >
              Add
            </Button>
            <Button size="sm" variant="quiet" onClick={handleCancel}>
              {mode === 'new' && subTasks.length > 0 ? 'Done' : 'Cancel'}
            </Button>
          </div>
        </form>
      ) : (
        subTasks.length === 0 && <p className="text-body-sm text-fg-muted">No sub-tasks.</p>
      )}
      {error && (
        <p role="alert" className="text-error text-label-sm mt-2">
          {error}
        </p>
      )}
    </section>
  );
});
