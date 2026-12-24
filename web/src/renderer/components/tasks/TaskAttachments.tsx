import { useId, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImageIcon, X } from 'lucide-react';
import { fetchAttachment } from '../../graphql/client.js';
import { iconSize } from '../../tokens/icon-size.js';
import { TaskSectionHeading } from './TaskSectionHeading.js';

interface TaskAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  byteSize: number;
}

type AttachmentImage = { url: string; failed: false } | { url: null; failed: boolean };

/**
 * Downloads the attachments with the session token and returns an object URL
 * for each. The app's content security policy allows `blob:` images, not the
 * backend's origin, so images can't load from a plain URL.
 *
 * This component owns every URL: a change to the list, or unmounting, aborts
 * the downloads and revokes the URLs together, so nothing can show a revoked
 * image. `retry` downloads them again.
 */
function useAttachmentImages(attachmentIds: string[]) {
  const [images, setImages] = useState<Record<string, AttachmentImage>>({});
  const [generation, setGeneration] = useState(0);
  const idsKey = attachmentIds.join('\n');

  useEffect(() => {
    const ids = idsKey ? idsKey.split('\n') : [];
    const controller = new AbortController();
    const urls: string[] = [];
    setImages({});
    for (const id of ids) {
      fetchAttachment(id, controller.signal).then(
        (blob) => {
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setImages((current) => ({ ...current, [id]: { url, failed: false } }));
        },
        () => {
          if (controller.signal.aborted) return;
          setImages((current) => ({ ...current, [id]: { url: null, failed: true } }));
        },
      );
    }
    return () => {
      controller.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [idsKey, generation]);

  const retry = useCallback(() => setGeneration((g) => g + 1), []);
  return { images, retry };
}

function AttachmentViewer({
  attachment,
  url,
  failed,
  onClose,
}: {
  attachment: TaskAttachmentItem;
  url?: string | null;
  failed?: boolean;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    // Capture on window runs before the app's shortcut listener on document,
    // so while the viewer is open no shortcut reaches the page behind it.
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        // Close is the only control, so focus stays on it.
        e.preventDefault();
        closeRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.filename}
      className="fixed inset-0 z-modal-backdrop flex items-center justify-center bg-surface-overlay p-8 animate-fade-in"
      onClick={onClose}
      data-testid="attachment-viewer"
    >
      {url ? (
        <img
          src={url}
          alt={attachment.filename}
          className="max-w-full max-h-full object-contain rounded-md"
        />
      ) : (
        <p role="status" className="rounded-md bg-surface-raised p-4 text-fg">
          {failed ? 'Couldn’t load the image. Close and reopen to retry.' : 'Loading image…'}
        </p>
      )}
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-md bg-surface-raised text-fg hover:bg-surface-hover"
        aria-label="Close"
      >
        <X className={iconSize.sm} />
      </button>
    </div>,
    document.body,
  );
}

// A discussion can contain hundreds of full-size originals. Mount the
// download only while its modal is open so closing also releases the blob.
export function ImageDialog({
  attachment,
  onClose,
}: {
  attachment: TaskAttachmentItem;
  onClose: () => void;
}) {
  const { images } = useAttachmentImages([attachment.id]);
  const image = images[attachment.id];
  return (
    <AttachmentViewer
      attachment={attachment}
      url={image?.url}
      failed={image?.failed}
      onClose={onClose}
    />
  );
}

export function ImageLinks({ attachments }: { attachments: TaskAttachmentItem[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpenId(null);
    opener.current?.focus();
  }, []);
  const selected = attachments.find((item) => item.id === openId);
  if (!attachments.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((item) => (
        <button
          key={item.id}
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-edge-subtle px-2 py-1 text-body-sm text-fg hover:bg-surface-hover"
          onClick={(event) => {
            opener.current = event.currentTarget;
            setOpenId(item.id);
          }}
        >
          <ImageIcon aria-hidden="true" className={iconSize.sm} />
          {item.filename}
          <span className="text-fg-muted">{Math.ceil(item.byteSize / 1024)} KB</span>
        </button>
      ))}
      {selected && <ImageDialog key={selected.id} attachment={selected} onClose={close} />}
    </div>
  );
}

/** Screenshots and other images attached to a task, opened full size on click. */
export function TaskAttachments({ attachments }: { attachments: TaskAttachmentItem[] }) {
  const headingId = useId();
  const previews = attachments.slice(0, 5);
  const { images, retry } = useAttachmentImages(previews.map((a) => a.id));
  const [openId, setOpenId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const openAttachment = attachments.find((a) => a.id === openId);
  const openUrl = openId ? images[openId]?.url : null;

  // Close the viewer if its attachment is no longer in the list, or its image
  // is gone (for example after the list was reloaded).
  useEffect(() => {
    if (openId && (!openAttachment || !openUrl)) setOpenId(null);
  }, [openId, openAttachment, openUrl]);

  const closeViewer = useCallback(() => {
    setOpenId(null);
    openerRef.current?.focus();
  }, []);

  if (attachments.length === 0) return null;

  return (
    <section aria-labelledby={headingId}>
      <TaskSectionHeading id={headingId} title="Attachments" count={attachments.length} />
      <ul className="flex flex-wrap gap-3">
        {previews.map((attachment) => {
          const image = images[attachment.id];
          const url = image?.url ?? null;
          const failed = image?.failed ?? false;
          return (
            <li key={attachment.id}>
              <button
                type="button"
                onClick={(e) => {
                  if (url) {
                    openerRef.current = e.currentTarget;
                    setOpenId(attachment.id);
                  } else if (failed) {
                    retry();
                  }
                }}
                disabled={!url && !failed}
                className="block w-32 h-32 rounded-md border border-edge-subtle bg-surface-inset overflow-hidden hover:border-edge transition-colors disabled:cursor-default"
                aria-label={
                  failed ? `Retry loading ${attachment.filename}` : `Open ${attachment.filename}`
                }
                data-testid={`attachment-${attachment.id}`}
              >
                {url ? (
                  <img src={url} alt={attachment.filename} className="w-full h-full object-cover" />
                ) : (
                  <span className="flex items-center justify-center w-full h-full text-label-sm text-fg-faint p-2 text-center">
                    {failed ? "Couldn't load. Click to retry" : 'Loading...'}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <ImageLinks attachments={attachments.slice(previews.length)} />

      {openAttachment && openUrl && (
        <AttachmentViewer attachment={openAttachment} url={openUrl} onClose={closeViewer} />
      )}
    </section>
  );
}
