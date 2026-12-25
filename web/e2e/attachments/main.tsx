import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { TaskAttachments } from '../../src/renderer/components/tasks/TaskAttachments.js';
import { AttachmentKind } from '../../src/renderer/graphql/__generated__/generated.js';

/** A bug report's screenshots, its app log and a PDF. The test answers their downloads. */
createRoot(document.getElementById('root')!).render(
  <div className="p-6 max-w-3xl">
    <TaskAttachments
      attachments={[
        {
          id: 'shot',
          filename: 'attachment-1.png',
          mimeType: 'image/png',
          kind: AttachmentKind.Image,
          byteSize: 68,
        },
        {
          id: 'gif',
          filename: 'attachment-2.gif',
          mimeType: 'image/gif',
          kind: AttachmentKind.Image,
          byteSize: 42,
        },
        {
          id: 'webp',
          filename: 'attachment-3.webp',
          mimeType: 'image/webp',
          kind: AttachmentKind.Image,
          byteSize: 44,
        },
        {
          id: 'log',
          filename: 'attachment-4.txt',
          mimeType: 'text/plain',
          kind: AttachmentKind.Text,
          byteSize: 23,
        },
        {
          id: 'pdf',
          filename: 'attachment-5.pdf',
          mimeType: 'application/pdf',
          kind: AttachmentKind.Pdf,
          byteSize: 9,
        },
      ]}
    />
  </div>,
);
