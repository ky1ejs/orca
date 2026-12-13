import { useCallback } from 'react';
import { ClipboardList } from 'lucide-react';
import { iconSize, iconStroke } from '../../tokens/icon-size.js';
import { EmptyState } from '../layout/EmptyState.js';
import { useMyTasks, type MyTask } from '../../hooks/useMyTasks.js';
import { useNavigation } from '../../navigation/context.js';
import { TaskGrid } from './TaskGrid.js';

export function MyTasksView() {
  const { tasks, count } = useMyTasks();
  const { navigate } = useNavigation();

  const handleOpen = useCallback(
    (task: MyTask) => {
      navigate({
        view: 'task',
        id: task.id,
        projectId: task.projectId,
        projectName: task.projectName,
        taskName: task.title,
        fromView: 'my-tasks',
      });
    },
    [navigate],
  );

  return (
    <div className="px-4 max-md:pt-4 md:px-6 pb-10">
      <div className="flex items-center gap-3 mb-6">
        <h1 className="text-heading-lg font-semibold text-fg">My Tasks</h1>
        {count > 0 && (
          <span className="text-label-sm text-fg-faint bg-surface-inset rounded-full px-2 py-0.5">
            {count}
          </span>
        )}
      </div>
      {count === 0 ? (
        <EmptyState
          icon={<ClipboardList className={iconSize.lg} strokeWidth={iconStroke.lg} />}
          title="No tasks assigned to you"
          description="Tasks assigned to you will appear here."
        />
      ) : (
        <TaskGrid label="My Tasks" tasks={tasks} onOpen={handleOpen} showAssignee={false} />
      )}
    </div>
  );
}
