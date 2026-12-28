import { useState, useRef } from 'react';
import { ImageDialog } from '../attachments/AttachmentViewer.js';
import { downloadAttachment } from '../attachments/attachment-files.js';
import { AttachmentKind, type ProjectQuery } from '../../graphql/__generated__/generated.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { CollapsibleContent } from '../shared/CollapsibleContent.js';

/**
 * A project's description. A link to one of its files opens an image in the
 * viewer and downloads any other file, so no other file is ever rendered. A
 * long description collapses; a failed download says so below the collapsed
 * frame, so the message shows however long the description is.
 */
export function ProjectDescription({
  description,
  attachments,
}: {
  description: string;
  attachments: NonNullable<ProjectQuery['project']>['attachments'];
}) {
  const opener = useRef<HTMLAnchorElement>(null);
  const [openReference, setOpenReference] = useState<string | null>(null);
  // The file a link last failed to download, if it did.
  const [failedDownload, setFailedDownload] = useState<string | null>(null);
  const selected = attachments.find(
    (a) => a.reference === openReference && a.kind === AttachmentKind.Image,
  );

  return (
    <>
      <CollapsibleContent className="mt-4" toggleClassName="mt-1">
        <div
          onClickCapture={(event) => {
            const link = event.target instanceof Element ? event.target.closest('a') : null;
            const linked = link && attachments.find((a) => a.reference === link.href);
            if (!linked) return;
            event.preventDefault();
            event.stopPropagation();
            setFailedDownload(null);
            if (linked.kind === AttachmentKind.Image) {
              opener.current = link;
              setOpenReference(linked.reference);
            } else void downloadAttachment(linked).catch(() => setFailedDownload(linked.filename));
          }}
        >
          <MarkdownRenderer content={description} />
        </div>
      </CollapsibleContent>
      {failedDownload && (
        <p role="alert" className="mt-2 text-label-sm text-error">
          Couldn't download {failedDownload}. Try again, or use its Download button below.
        </p>
      )}
      {selected && (
        <ImageDialog
          attachment={selected}
          onClose={() => {
            setOpenReference(null);
            opener.current?.focus();
          }}
        />
      )}
    </>
  );
}
