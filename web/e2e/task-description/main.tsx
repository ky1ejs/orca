import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { TaskDetailDescription } from '../../src/renderer/components/tasks/TaskDetailDescription.js';
import { description } from './description.js';

declare global {
  interface Window {
    /** Descriptions the component saved, for the test to read. */
    savedDescriptions: (string | null | undefined)[];
  }
}

window.savedDescriptions = [];

createRoot(document.getElementById('root')!).render(
  <div className="p-6 max-w-3xl">
    <TaskDetailDescription
      description={description}
      taskId="1"
      updateTask={async (_id, input) => {
        window.savedDescriptions.push(input.description);
      }}
    />
    {/* Stands in for the rest of the task page, so the page can scroll. */}
    <div className="h-[250px]" />
  </div>,
);
