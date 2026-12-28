import { useState } from 'react';
import { CornerLeftUp, X } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { TaskQuery } from '../../graphql/__generated__/generated.js';
import { useUpdateTask } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { BlockedTag } from './BlockedTag.js';

type ParentTask = NonNullable<NonNullable<TaskQuery['task']>['parent']>;

interface TaskParentLinkProps {
  parent: ParentTask;
  taskId: string;
  onMutate?: () => void;
}

/** "Sub-task of" line above a sub-task's title: opens the parent, or detaches from it. */
export function TaskParentLink({ parent, taskId, onMutate }: TaskParentLinkProps) {
  const { navigate } = useNavigation();
  const { updateTask } = useUpdateTask();
  const [detaching, setDetaching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDetach = async () => {
    setError(null);
    setDetaching(true);
    try {
      const result = await updateTask(taskId, { parentId: null });
      if (result.error) {
        setError(graphQLErrorMessage(result.error));
        return;
      }
      onMutate?.();
    } finally {
      setDetaching(false);
    }
  };

  return (
    <div className="mb-3" data-testid="parent-task-link">
      <div className="group inline-flex max-w-full items-center gap-1.5 text-label-md text-fg-muted">
        <CornerLeftUp className={`${iconSize.xs} shrink-0 text-fg-faint`} />
        <span className="shrink-0 whitespace-nowrap">Sub-task of</span>
        <button
          type="button"
          onClick={() => navigate({ view: 'task', id: parent.id })}
          className="inline-flex min-w-0 items-center gap-1.5 text-left transition-colors hover:text-fg touch:min-h-11"
        >
          <span className="font-mono text-code shrink-0">{parent.displayId}</span>
          <span className="min-w-0 max-md:wrap-anywhere md:max-w-[40ch] md:truncate">
            {parent.title}
          </span>
          {parent.isBlocked && <BlockedTag className="text-label-sm" />}
        </button>
        <button
          type="button"
          onClick={handleDetach}
          disabled={detaching}
          className="reveal-on-hover tap-target p-0.5 text-fg-faint hover:text-error rounded transition-all"
          title="Make this a top-level task"
          aria-label={`Remove from ${parent.displayId}`}
        >
          <X className={iconSize.xs} />
        </button>
      </div>
      {error && <p className="text-error text-label-sm mt-1">{error}</p>}
    </div>
  );
}
