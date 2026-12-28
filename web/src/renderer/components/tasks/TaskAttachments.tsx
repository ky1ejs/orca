import { useId, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileText, ImageIcon, X } from 'lucide-react';
import { fetchAttachment } from '../../graphql/client.js';
import { AttachmentKind } from '../../graphql/__generated__/generated.js';
import { getPlatform } from '../../platform/usePlatform.js';
import { iconSize } from '../../tokens/icon-size.js';
import { SectionHeading } from '../ui/SectionHeading.js';

interface TaskAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  /** From the server: only an IMAGE is rendered; every other kind is a file to download. */
  kind: AttachmentKind;
  byteSize: number;
}

function isImage(attachment: TaskAttachmentItem): boolean {
  return attachment.kind === AttachmentKind.Image;
}

/** Images shown as thumbnails; the rest are listed as buttons by ImageLinks. */
const MAX_PREVIEWS = 5;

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

/**
 * Images as buttons that open the viewer. Only image types are listed, so a
 * file of any other type is never rendered.
 */
export function ImageLinks({ attachments: items }: { attachments: TaskAttachmentItem[] }) {
  const attachments = items.filter(isImage);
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

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Saves the file without rendering it: whoever attached it chose its content,
 * and it may come from outside the team. The desktop app asks the main
 * process, which shows a save dialog: its page loads from file://, where a
 * `download` link doesn't save. The browser saves through a temporary
 * `download` link.
 */
async function saveBlob(blob: Blob, filename: string): Promise<void> {
  const platform = getPlatform();
  if (platform.kind === 'electron') {
    await platform.orca.files.save(filename, new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // The download reads the URL after the click returns, so it's freed later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

type DownloadState = 'idle' | 'downloading' | 'failed';

const DOWNLOAD_LABELS: Record<DownloadState, string> = {
  idle: 'Download',
  downloading: 'Downloading...',
  failed: 'Try again',
};

/** Downloads an attachment and saves it, without rendering it. */
export async function downloadAttachment(attachment: { id: string; filename: string }) {
  await saveBlob(await fetchAttachment(attachment.id), attachment.filename);
}

/** A non-image attachment: its name and size, and a button that downloads it. */
function AttachmentFileRow({ attachment }: { attachment: TaskAttachmentItem }) {
  const [state, setState] = useState<DownloadState>('idle');

  const download = async () => {
    setState('downloading');
    try {
      await downloadAttachment(attachment);
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <li
      className="flex items-center gap-2 rounded-md border border-edge-control bg-surface-inset px-3 py-2"
      data-testid={`attachment-${attachment.id}`}
    >
      <FileText className={`${iconSize.sm} shrink-0 text-fg-faint`} aria-hidden="true" />
      <span className="truncate text-fg">{attachment.filename}</span>
      <span className="shrink-0 text-label-sm text-fg-faint">
        {formatByteSize(attachment.byteSize)}
      </span>
      {state === 'failed' && (
        <span className="shrink-0 text-label-sm text-fg-faint">Couldn't download.</span>
      )}
      <button
        type="button"
        onClick={download}
        disabled={state === 'downloading'}
        className="ml-auto flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-label-sm text-fg hover:bg-surface-hover disabled:cursor-default disabled:text-fg-faint"
        aria-label={`Download ${attachment.filename}`}
      >
        <Download className={iconSize.sm} aria-hidden="true" />
        {DOWNLOAD_LABELS[state]}
      </button>
    </li>
  );
}

/** Files that aren't images, each a row that only downloads. */
function AttachmentFileList({
  attachments,
  className = '',
}: {
  attachments: TaskAttachmentItem[];
  className?: string;
}) {
  const files = attachments.filter((a) => !isImage(a));
  if (!files.length) return null;
  return (
    <ul className={`flex flex-col gap-2 ${className}`}>
      {files.map((attachment) => (
        <AttachmentFileRow key={attachment.id} attachment={attachment} />
      ))}
    </ul>
  );
}

/**
 * The files on a comment or decision answer: images as buttons that open the
 * viewer, then every other file as a row that only downloads.
 */
export function MessageAttachments({ attachments }: { attachments: TaskAttachmentItem[] }) {
  return (
    <>
      <ImageLinks attachments={attachments} />
      <AttachmentFileList attachments={attachments} className="mt-2" />
    </>
  );
}

/**
 * Files attached to a task or project. The first five images show as
 * thumbnails and the rest as buttons, and each opens full size on click;
 * other files, such as an app's log or a PDF, are listed apart and only
 * download.
 */
export function TaskAttachments({
  attachments,
  showWhenEmpty,
}: {
  attachments: TaskAttachmentItem[];
  showWhenEmpty?: boolean;
}) {
  const headingId = useId();
  const imageAttachments = attachments.filter(isImage);
  const previews = imageAttachments.slice(0, MAX_PREVIEWS);
  const { images, retry } = useAttachmentImages(previews.map((a) => a.id));
  const [openId, setOpenId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const openAttachment = previews.find((a) => a.id === openId);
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

  if (attachments.length === 0 && !showWhenEmpty) return null;

  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId} title="Attachments" count={attachments.length} />
      {previews.length > 0 && (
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
                  className="block w-32 h-32 rounded-md border border-edge-control bg-surface-inset overflow-hidden hover:border-edge transition-colors disabled:cursor-default"
                  aria-label={
                    failed ? `Retry loading ${attachment.filename}` : `Open ${attachment.filename}`
                  }
                  data-testid={`attachment-${attachment.id}`}
                >
                  {url ? (
                    <img
                      src={url}
                      alt={attachment.filename}
                      className="w-full h-full object-cover"
                    />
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
      )}
      <ImageLinks attachments={imageAttachments.slice(previews.length)} />
      <AttachmentFileList
        attachments={attachments}
        className={imageAttachments.length > 0 ? 'mt-3' : ''}
      />

      {openAttachment && openUrl && (
        <AttachmentViewer attachment={openAttachment} url={openUrl} onClose={closeViewer} />
      )}
    </section>
  );
}
