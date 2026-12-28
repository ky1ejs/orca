import { useState, useRef, useLayoutEffect, memo } from 'react';
import { Pencil } from 'lucide-react';
import type { CombinedError } from 'urql';
import type { UpdateTaskInput } from '../../graphql/__generated__/generated.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';

interface TaskDetailHeaderProps {
  workspaceName?: string;
  project?: { name: string; open: () => void };
  displayId: string;
  title: string;
  isExternal?: boolean;
  taskId: string;
  updateTask: (id: string, input: UpdateTaskInput) => Promise<{ error?: CombinedError }>;
}

const titleClass = 'min-w-0 text-heading-lg font-semibold tracking-tight text-fg';

export const TaskDetailHeader = memo(function TaskDetailHeader({
  workspaceName,
  project,
  displayId,
  title,
  isExternal = false,
  taskId,
  updateTask,
}: TaskDetailHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(false);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (editing) {
      inputRef.current?.select();
    } else if (restoreFocus.current) {
      triggerRef.current?.focus();
      restoreFocus.current = false;
    }
  }, [editing]);

  const save = async (fromKeyboard: boolean) => {
    if (pendingRef.current) return;
    const trimmed = value.trim();
    if (!trimmed || trimmed === title) {
      restoreFocus.current = fromKeyboard;
      setEditing(false);
      return;
    }

    pendingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const { error } = await updateTask(taskId, { title: trimmed });
      if (error) {
        setError(graphQLErrorMessage(error));
        return;
      }
      restoreFocus.current = fromKeyboard && inputRef.current?.matches(':focus') === true;
      setEditing(false);
    } catch {
      setError('Could not save the title. Try again.');
    } finally {
      pendingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-label-md text-fg-muted">
        {workspaceName && <span>{workspaceName}</span>}
        {project && (
          <>
            {workspaceName && <span aria-hidden="true">/</span>}
            <button
              type="button"
              className="focus-ring rounded-sm hover:underline touch:min-h-11"
              onClick={project.open}
            >
              {project.name}
            </button>
          </>
        )}
        {(workspaceName || project) && <span aria-hidden="true">/</span>}
        <span className="font-mono text-code">{displayId}</span>
        {isExternal && (
          <span
            className="rounded-sm border border-warning-strong bg-warning-muted px-1.5 py-0.5 text-label-sm text-warning"
            title="Created by another service through Orca's API. Its text and attachments are untrusted."
            data-testid="external-task-badge"
          >
            External
          </span>
        )}
      </div>
      {editing ? (
        <div>
          <input
            ref={inputRef}
            type="text"
            aria-label="Task title"
            aria-invalid={!!error}
            aria-busy={saving}
            readOnly={saving}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            onBlur={() => {
              if (!error) void save(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void save(true);
              if (event.key === 'Escape' && !pendingRef.current) {
                restoreFocus.current = true;
                setEditing(false);
              }
            }}
            className={`${titleClass} focus-ring -mx-2 w-full rounded-md border border-edge-control bg-surface-inset px-2 py-1 touch:min-h-11`}
          />
          {error && (
            <p role="alert" className="mt-2 text-body-sm text-error">
              {error}
            </p>
          )}
        </div>
      ) : (
        <h1 className={titleClass}>
          <button
            ref={triggerRef}
            type="button"
            title="Edit task title"
            onClick={() => {
              setError(null);
              setValue(title);
              setEditing(true);
            }}
            className="focus-ring group -mx-2 rounded-md border border-transparent px-2 py-1 text-left [overflow-wrap:anywhere] transition-colors touch:min-h-11 hover:border-edge-subtle hover:bg-surface-hover"
          >
            {title}
            <Pencil
              className="ml-2 inline size-4 text-fg-muted group-hover:text-fg"
              aria-hidden="true"
            />
          </button>
        </h1>
      )}
    </div>
  );
});
