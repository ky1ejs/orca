import { AttachmentItem } from './AttachmentItem.js';
import { useAttachmentViewer } from './AttachmentViewer.js';
import { isImage, type AttachmentItem as File } from './attachment-files.js';

export function MessageAttachments({ attachments }: { attachments: File[] }) {
  const { open, viewer } = useAttachmentViewer(attachments.filter(isImage));
  if (!attachments.length) return null;
  return (
    <>
      <ul className="mt-2 border-b border-edge">
        {attachments.map((attachment) => (
          <AttachmentItem
            compact
            key={attachment.id}
            attachment={attachment}
            onOpen={(event) => open(attachment.id, event)}
          />
        ))}
      </ul>
      {viewer}
    </>
  );
}
