import { useState } from 'react';
import { TaskStatus } from '../../graphql/__generated__/generated.js';
import { TaskTableInlineCreate } from './TaskTableInlineCreate.js';
import { EmptyTaskList } from '../layout/EmptyState.js';
import { TaskGrid, type TaskGridTask } from './TaskGrid.js';

interface TaskTableProps {
  projectId: string;
  tasks: TaskGridTask[];
  onTaskClick: (task: TaskGridTask) => void;
}

/** A project's tasks, grouped by status, with a new-task form in each group. */
export function TaskTable({ projectId, tasks, onTaskClick }: TaskTableProps) {
  const [inlineCreateStatus, setInlineCreateStatus] = useState<TaskStatus | null>(null);

  if (tasks.length === 0 && !inlineCreateStatus) {
    return <EmptyTaskList onCreateTask={() => setInlineCreateStatus(TaskStatus.Todo)} />;
  }

  return (
    <TaskGrid
      label="Tasks"
      tasks={tasks}
      onOpen={onTaskClick}
      onAddToGroup={setInlineCreateStatus}
      renderGroupStart={(status) =>
        inlineCreateStatus === status && (
          <TaskTableInlineCreate
            projectId={projectId}
            status={status}
            onClose={() => setInlineCreateStatus(null)}
          />
        )
      }
    />
  );
}
