import { useEffect } from 'react';
import { useQuery } from 'urql';
import { TaskByDisplayIdDocument } from '../../graphql/__generated__/generated.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { TaskDetailSkeleton } from '../layout/Skeleton.js';

/**
 * A task's address names it by display ID, such as `/orca/tasks/ORCA-42`.
 * This looks the task up in the open workspace and then shows it, keeping the
 * same history entry.
 */
export function TaskAddressLookup({ displayId }: { displayId: string }) {
  const { current, replace } = useNavigation();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const [{ data, fetching, error }] = useQuery({
    query: TaskByDisplayIdDocument,
    variables: { displayId, workspaceId: workspaceId ?? '' },
    pause: !workspaceId,
  });
  const task = data?.taskByDisplayId;

  // TaskDetail fills in the task's names once it has the ID.
  const taskId = task?.id;
  useEffect(() => {
    if (taskId) replace({ ...current, id: taskId });
  }, [taskId, current, replace]);

  if (error) {
    return (
      <div className="p-4 md:p-6 text-error">
        <p>Error loading task: {error.message}</p>
      </div>
    );
  }
  if (!workspaceId || fetching || task) return <TaskDetailSkeleton />;
  return (
    <div className="p-4 md:p-6 text-fg-muted" data-testid="task-address-not-found">
      <p>
        {displayId} isn't in {currentWorkspace?.name ?? 'this workspace'}.
      </p>
    </div>
  );
}
