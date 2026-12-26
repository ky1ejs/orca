import { useMemo } from 'react';
import { useMe } from './useGraphQL.js';
import { useWorkspaceData } from '../workspace/workspace-data-context.js';
import type { TaskGridTask } from '../components/tasks/TaskGrid.js';

export type MyTask = TaskGridTask & { projectId?: string };

export function useMyTasks() {
  const { data: meData } = useMe();
  const { projects, inboxTasks, fetching } = useWorkspaceData();

  const currentUserId = meData?.me?.id;

  const tasks = useMemo((): MyTask[] => {
    if (!currentUserId) return [];

    const result: MyTask[] = [];

    // Collect from all projects (workspace.projects includes both initiative and standalone)
    for (const project of projects) {
      if (project.archivedAt) continue;
      for (const task of project.tasks) {
        if (task.assignee?.id === currentUserId) {
          result.push({
            id: task.id,
            displayId: task.displayId,
            title: task.title,
            status: task.status,
            isBlocked: task.isBlocked,
            priority: task.priority,
            assignee: task.assignee,
            labels: task.labels,
            pullRequestCount: task.pullRequestCount,
            projectId: project.id,
            projectName: project.name,
          });
        }
      }
    }

    // Collect from inbox (unassociated tasks)
    for (const task of inboxTasks) {
      if (task.assignee?.id === currentUserId) {
        result.push({
          id: task.id,
          displayId: task.displayId,
          title: task.title,
          status: task.status,
          isBlocked: task.isBlocked,
          priority: task.priority,
          assignee: task.assignee,
          labels: task.labels,
          pullRequestCount: task.pullRequestCount,
        });
      }
    }

    return result;
  }, [currentUserId, projects, inboxTasks]);

  return { tasks, count: tasks.length, loading: fetching };
}
