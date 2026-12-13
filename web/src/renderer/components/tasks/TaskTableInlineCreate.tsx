import { useEffect, useRef, useState } from 'react';
import { useCreateTask } from '../../hooks/useGraphQL.js';
import { useWorkspace } from '../../workspace/context.js';
import type { TaskStatus } from '../../graphql/__generated__/generated.js';

interface TaskTableInlineCreateProps {
  projectId: string;
  status: TaskStatus;
  onClose: () => void;
}

export function TaskTableInlineCreate({ projectId, status, onClose }: TaskTableInlineCreateProps) {
  const { createTask } = useCreateTask();
  const { currentWorkspace } = useWorkspace();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const handleSubmit = async () => {
    if (!title.trim() || !currentWorkspace) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await createTask({
        title: title.trim(),
        projectId,
        workspaceId: currentWorkspace.id,
        status,
      });
      if (result.error) {
        setError(result.error.message);
        setSubmitting(false);
        return;
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create task');
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !submitting) {
      e.preventDefault();
      e.stopPropagation();
      handleSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="px-3 max-md:px-4 py-2 border-l-2 border-fg bg-surface-overlay/30 transition-all duration-150">
      <div className="flex flex-col gap-1.5">
        <input
          ref={titleRef}
          type="text"
          placeholder="Task title"
          enterKeyHint="done"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={submitting}
          className="w-full px-2 py-1 bg-transparent border-none text-fg text-body-sm placeholder-fg-faint focus:outline-none"
        />
      </div>
      {error && <p className="text-error text-label-sm mt-1 px-2">{error}</p>}
      <p className="text-fg-faint text-label-sm mt-1 px-2 touch:hidden">
        Press Enter to create, Escape to cancel
      </p>
      {/* A touch screen may have no Escape key, and Enter is easy to miss. */}
      <div className="hidden touch:flex gap-2 mt-2 px-2">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting || !title.trim()}
          className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50"
        >
          Add task
        </button>
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 text-fg-muted hover:text-fg text-label-md rounded-md transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
