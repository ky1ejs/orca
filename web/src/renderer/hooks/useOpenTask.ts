import { useCallback } from 'react';
import { useClient } from 'urql';
import { TaskByDisplayIdDocument } from '../graphql/__generated__/generated.js';
import { useNavigation } from '../navigation/context.js';

/**
 * Returns a function that looks a task up by display ID in a workspace and
 * opens it. It resolves to false when the task can't be found or the lookup
 * fails, so the caller can tell the user.
 */
export function useOpenTaskByDisplayId(): (
  displayId: string,
  workspaceId: string,
) => Promise<boolean> {
  const client = useClient();
  const { navigate } = useNavigation();

  return useCallback(
    async (displayId, workspaceId) => {
      const result = await client
        .query(TaskByDisplayIdDocument, { displayId, workspaceId })
        .toPromise();
      const task = result.error ? null : result.data?.taskByDisplayId;
      if (!task) return false;
      navigate({
        view: 'task',
        id: task.id,
        displayId: task.displayId,
        taskName: task.title,
        projectId: task.projectId ?? undefined,
        projectName: task.project?.name,
      });
      return true;
    },
    [client, navigate],
  );
}
