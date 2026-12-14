import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { TaskAttachments } from '../../src/renderer/components/tasks/TaskAttachments.js';

/** A bug report's screenshot and its app log. The test answers their downloads. */
createRoot(document.getElementById('root')!).render(
  <div className="p-6 max-w-3xl">
    <TaskAttachments
      attachments={[
        { id: 'shot', filename: 'attachment-1.png', mimeType: 'image/png', byteSize: 68 },
        { id: 'log', filename: 'attachment-2.txt', mimeType: 'text/plain', byteSize: 23 },
      ]}
    />
  </div>,
);
