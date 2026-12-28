import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Link, X } from 'lucide-react';
import { attachmentReference } from '../../graphql/client.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { useAttachmentImage } from './AttachmentImage.js';
import { downloadAttachment, type AttachmentItem } from './attachment-files.js';

export function useAttachmentViewer(images: AttachmentItem[]) {
  const [selectedId, setSelected] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setSelected(undefined);
    opener.current?.focus();
  }, []);
  const index = images.findIndex(({ id }) => id === selectedId);
  return {
    open: (id: string, event: MouseEvent<HTMLButtonElement>) => {
      opener.current = event.currentTarget;
      setSelected(id);
    },
    viewer:
      index >= 0 ? (
        <AttachmentViewer
          attachment={images[index]}
          position={index + 1}
          count={images.length}
          onMove={(step) => {
            const next = images[index + step];
            if (next) setSelected(next.id);
          }}
          onClose={close}
        />
      ) : null,
  };
}

export function ImageDialog({
  attachment,
  onClose,
}: {
  attachment: AttachmentItem;
  onClose: () => void;
}) {
  return <AttachmentViewer attachment={attachment} position={1} count={1} onClose={onClose} />;
}

function AttachmentViewer({
  attachment,
  position,
  count,
  onMove,
  onClose,
}: {
  attachment: AttachmentItem;
  position: number;
  count: number;
  onMove?: (step: number) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onMove, onClose });
  useLayoutEffect(() => {
    handlers.current = { onMove, onClose };
  }, [onMove, onClose]);

  useLayoutEffect(() => {
    closeRef.current?.focus();
    // Prevent document-level application shortcuts while allowing native
    // button activation from Enter and Space.
    function keydown(event: KeyboardEvent) {
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') handlers.current.onClose();
        else handlers.current.onMove?.(event.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const controls = Array.from(
          dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
        );
        const current = controls.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          current < 0
            ? event.shiftKey
              ? controls.length - 1
              : 0
            : (current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
        controls[next]?.focus();
        return;
      }
    }
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, []);

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={attachment.filename}
      className="fixed inset-0 z-modal-backdrop flex flex-col bg-surface-overlay/95"
      onClick={onClose}
      onKeyDown={(event) => event.stopPropagation()}
      data-testid="attachment-viewer"
    >
      <ViewerContent {...{ attachment, position, count, onMove, onClose, closeRef }} />
    </div>,
    document.body,
  );
}

function ViewerContent({
  attachment,
  position,
  count,
  onMove,
  onClose,
  closeRef,
}: {
  attachment: AttachmentItem;
  position: number;
  count: number;
  onMove?: (step: number) => void;
  onClose: () => void;
  closeRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { url, blob, failed, retry } = useAttachmentImage(attachment.id);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  return (
    <>
      <div
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-edge px-3 py-2"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2" aria-live="polite">
          <span className="min-w-0 break-words text-label-md text-fg">{attachment.filename}</span>
          <span className="text-label-sm text-fg-muted">
            {position} of {count}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="quiet"
            size="sm"
            icon={<Link />}
            onClick={async () => {
              setError('');
              try {
                await navigator.clipboard.writeText(
                  attachment.reference ?? attachmentReference(attachment.id),
                );
                setStatus('Link copied.');
              } catch {
                setError('Could not copy the link.');
              }
            }}
          >
            Copy link
          </Button>
          <Button
            variant="quiet"
            size="sm"
            icon={<Download />}
            busy={downloading}
            busyLabel="Downloading…"
            onClick={async () => {
              setError('');
              setDownloading(true);
              try {
                await downloadAttachment(attachment, blob);
              } catch {
                setError('Could not download the file.');
              } finally {
                setDownloading(false);
              }
            }}
          >
            Download
          </Button>
          <IconButton ref={closeRef} label="Close" icon={<X />} onClick={onClose} />
        </div>
        <span role="status" className="sr-only">
          {status}
        </span>
        {error && (
          <p role="alert" className="basis-full text-label-sm text-error">
            {error}
          </p>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 p-2 sm:gap-4 sm:p-5">
        {count > 1 ? (
          <IconButton
            className="bg-surface-raised"
            label="Previous image"
            icon={<ChevronLeft />}
            aria-disabled={position === 1}
            onClick={(event) => {
              event.stopPropagation();
              onMove?.(-1);
            }}
          />
        ) : (
          <span />
        )}
        <div className="flex h-full min-h-0 items-center justify-center">
          {url ? (
            <img
              src={url}
              alt={attachment.filename}
              className="max-h-full max-w-full rounded-lg object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          ) : (
            <div className="text-center" onClick={(event) => event.stopPropagation()}>
              <p role="status" className="text-fg">
                {failed ? 'Could not load the image.' : 'Loading image…'}
              </p>
              {failed && (
                <Button size="sm" variant="quiet" onClick={retry}>
                  Retry
                </Button>
              )}
            </div>
          )}
        </div>
        {count > 1 ? (
          <IconButton
            className="bg-surface-raised"
            label="Next image"
            icon={<ChevronRight />}
            aria-disabled={position === count}
            onClick={(event) => {
              event.stopPropagation();
              onMove?.(1);
            }}
          />
        ) : (
          <span />
        )}
      </div>
    </>
  );
}
