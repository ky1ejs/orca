import { useState, type MouseEvent } from 'react';
import { ImageIcon } from 'lucide-react';
import { attachmentReference } from '../../graphql/client.js';
import { FileRow } from '../ui/FileRow.js';
import { FileTile } from '../ui/FileTile.js';
import { ConfirmInPlace } from '../ui/ConfirmInPlace.js';
import { useAttachmentImage, useNearViewport } from './AttachmentImage.js';
import {
  downloadAttachment,
  fileType,
  formatByteSize,
  isImage,
  type AttachmentItem as File,
} from './attachment-files.js';

export function AttachmentItem({
  attachment,
  onOpen,
  onRemove,
  compact = false,
}: {
  attachment: File;
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
  onRemove?: () => Promise<void>;
  compact?: boolean;
}) {
  const [observerNode, setObserverNode] = useState<HTMLLIElement | null>(null);
  const near = useNearViewport(observerNode);
  const image = isImage(attachment);
  const { url, blob, failed, retry } = useAttachmentImage(
    image && near ? attachment.id : undefined,
  );
  const [confirming, setConfirming] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const name = attachment.filename;
  const size = formatByteSize(attachment.byteSize);

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setError('');
    try {
      await downloadAttachment(attachment, blob);
    } catch {
      setError('Could not download the file. Try again.');
    } finally {
      setDownloading(false);
    }
  }

  async function copyLink() {
    setError('');
    setFeedback('');
    try {
      await navigator.clipboard.writeText(
        attachment.reference ?? attachmentReference(attachment.id),
      );
      setFeedback('Link copied.');
    } catch {
      setError('Could not copy the link.');
    }
  }

  const confirmation =
    confirming && onRemove ? (
      <ConfirmInPlace
        initiallyAsking
        focusOnMount
        question="Remove for everyone?"
        confirmLabel="Remove"
        cancelLabel="Keep"
        busyLabel="Removing…"
        onConfirm={onRemove}
        onCancel={() => {
          setConfirming(false);
          requestAnimationFrame(() =>
            observerNode?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus(),
          );
        }}
      >
        Remove
      </ConfirmInPlace>
    ) : undefined;

  const actions = {
    name,
    size,
    onDownload: download,
    onCopyLink: compact ? undefined : copyLink,
    onRemove: onRemove ? () => setConfirming(true) : undefined,
    confirmation,
  };
  return (
    <li
      ref={setObserverNode}
      className={image && !compact ? 'min-w-0' : 'min-w-0 border-t border-edge py-2'}
      data-testid={`attachment-${attachment.id}`}
    >
      {image && !compact ? (
        <FileTile
          {...actions}
          src={url}
          onOpen={onOpen}
          onPreviewRetry={failed ? retry : undefined}
        />
      ) : (
        <FileRow
          {...actions}
          type={image ? undefined : fileType(attachment.mimeType)}
          downloading={downloading}
          preview={
            image ? (
              <button
                type="button"
                aria-label={`Open ${name}`}
                onClick={onOpen}
                className="focus-ring grid h-9 w-14 shrink-0 place-items-center overflow-hidden rounded-md border border-edge-control bg-surface-raised"
              >
                {url ? (
                  <img src={url} alt="" className="size-full object-cover object-top" />
                ) : (
                  <ImageIcon aria-hidden="true" className="size-4 text-fg-muted" />
                )}
              </button>
            ) : undefined
          }
        />
      )}
      <span className="sr-only" role="status">
        {feedback}
      </span>
      {error && (
        <p className="text-label-sm text-error" role="status">
          {error}
        </p>
      )}
    </li>
  );
}
