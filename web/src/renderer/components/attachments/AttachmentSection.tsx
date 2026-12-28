import { Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import {
  ATTACHMENT_ACCEPT,
  attachmentTypeOf,
  checkAttachmentSelection,
} from '../../attachments/attachment-types.js';
import { AttachmentKind } from '../../graphql/__generated__/generated.js';
import {
  createAttachmentUploader,
  removeAttachment,
  uploadFailure,
} from '../../graphql/uploads.js';
import { Button } from '../ui/Button.js';
import { DropSlot } from '../ui/DropSlot.js';
import { FileRow } from '../ui/FileRow.js';
import { FileTile } from '../ui/FileTile.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { AttachmentDropHighlight, slotsFor, useAttachmentDrop } from './AttachmentDrop.js';
import { AttachmentItem } from './AttachmentItem.js';
import { useAttachmentViewer } from './AttachmentViewer.js';
import { formatByteSize, isImage, type AttachmentItem as File } from './attachment-files.js';

type UploadEntry = {
  key: number;
  file: globalThis.File;
  delay: number;
  error?: { reason: string; retryable: boolean };
  attachment?: File;
  preview?: string;
};

export function AttachmentSection({
  id,
  name,
  target,
  attachments,
  refresh,
}: {
  id: string;
  name: string;
  target: 'PROJECT' | 'TASK';
  attachments: File[];
  refresh: () => void;
}) {
  const headingId = useId();
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const expand = useRef<{ expand: () => void }>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const pendingNumber = useRef(0);
  const ownedPreviews = useRef(new Set<string>());
  const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => {
    const urls = ownedPreviews.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  const [upload] = useState(createAttachmentUploader);
  const [pending, setPending] = useState<UploadEntry[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const [attachedCount, setAttachedCount] = useState(0);
  useEffect(() => {
    // Keep the upload slots in selection order until the batch finishes and
    // the server list confirms the successful files.
    setPending((entries) => {
      if (entries.some((entry) => !entry.attachment && !entry.error)) return entries;
      const remaining = entries.filter(
        (entry) => !entry.attachment || !attachments.some(({ id }) => id === entry.attachment?.id),
      );
      return remaining.length === entries.length ? entries : remaining;
    });
  }, [attachments, pending]);
  const uploadIds = new Set(
    pending.flatMap((entry) => (entry.attachment ? [entry.attachment.id] : [])),
  );
  const stored = attachments.filter(({ id }) => !removed.has(id) && !uploadIds.has(id));
  const uploaded = pending.flatMap((entry) => (entry.attachment ? [entry.attachment] : []));
  const current = [...uploaded, ...stored];
  const images = stored.filter(isImage);
  const files = stored.filter((file) => !isImage(file));
  const pendingImages = pending.filter(({ file }) => attachmentTypeOf(file)?.kind === 'IMAGE');
  const pendingFiles = pending.filter(({ file }) => attachmentTypeOf(file)?.kind !== 'IMAGE');
  const { open, viewer } = useAttachmentViewer(current.filter(isImage));
  const drag = useAttachmentDrop(root, queue);
  const slotCount = slotsFor(drag);

  function finish(key: number) {
    setPending((entries) => entries.filter((entry) => entry.key !== key));
  }

  function releasePreview(url: string | undefined) {
    if (url && ownedPreviews.current.delete(url)) URL.revokeObjectURL(url);
  }

  function releaseStoredPreview(id: string, url: string | undefined) {
    if (!url) return;
    releasePreview(url);
    setPreviews((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  async function send(entry: UploadEntry) {
    const { file, preview } = entry;
    try {
      const idOfFile = await upload(target, id, file);
      const type = attachmentTypeOf(file);
      const kind =
        type?.kind === 'IMAGE'
          ? AttachmentKind.Image
          : type?.kind === 'PDF'
            ? AttachmentKind.Pdf
            : AttachmentKind.Text;
      const attachment = {
        id: idOfFile,
        filename: file.name,
        mimeType: type?.mimeType ?? file.type,
        kind,
        byteSize: file.size,
      };
      setPending((entries) =>
        entries.map((item) => (item.key === entry.key ? { ...item, attachment } : item)),
      );
      if (preview) setPreviews((current) => ({ ...current, [idOfFile]: preview }));
      setAttachedCount((count) => count + 1);
      refresh();
    } catch (error) {
      setPending((entries) =>
        entries.map((item) =>
          item.key === entry.key ? { ...item, error: uploadFailure(error) } : item,
        ),
      );
    }
  }

  function queue(files: globalThis.File[]) {
    if (!files.length) return;
    expand.current?.expand();
    setAttachedCount(0);
    const selection: globalThis.File[] = [];
    const entries = files.map((file, index): UploadEntry => {
      const reason = checkAttachmentSelection([...selection, file]);
      if (!reason) selection.push(file);
      const type = attachmentTypeOf(file);
      let preview: string | undefined;
      if (type?.kind === 'IMAGE' && file.size > 0 && file.size <= type.maxBytes) {
        preview = URL.createObjectURL(file.slice(0, file.size, type.mimeType));
        ownedPreviews.current.add(preview);
      }
      return {
        preview,
        key: pendingNumber.current++,
        file,
        delay: index * 60,
        error: reason ? { reason, retryable: false } : undefined,
      };
    });
    setPending((list) => [...list, ...entries]);
    entries.forEach((entry) => {
      if (!entry.error) void send(entry);
    });
  }

  async function remove(file: File) {
    const result = await removeAttachment(file.id);
    if (!result.deleteAttachment) throw new Error('File removal failed.');
    setRemoved((ids) => new Set(ids).add(file.id));
    releaseStoredPreview(file.id, previews[file.id]);
    setPending((entries) => entries.filter((entry) => entry.attachment?.id !== file.id));
    attachButton.current?.focus();
    refresh();
  }

  function renderStored(attachment: File) {
    return (
      <AttachmentItem
        key={attachment.id}
        attachment={attachment}
        localPreview={previews[attachment.id]}
        onPreviewLoaded={() => releaseStoredPreview(attachment.id, previews[attachment.id])}
        onOpen={(event) => open(attachment.id, event)}
        onRemove={() => remove(attachment)}
      />
    );
  }

  function renderUpload(entry: UploadEntry) {
    return entry.attachment ? (
      renderStored(entry.attachment)
    ) : (
      <PendingUpload
        key={entry.key}
        entry={entry}
        onRetry={() => {
          setPending((list) =>
            list.map((item) => (item.key === entry.key ? { ...item, error: undefined } : item)),
          );
          void send(entry);
        }}
        onDismiss={() => {
          finish(entry.key);
          releasePreview(entry.preview);
          attachButton.current?.focus();
        }}
      />
    );
  }

  const gridClass =
    target === 'TASK'
      ? 'grid grid-cols-2 gap-3'
      : 'grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4 xl:gap-5';

  return (
    <section
      ref={root}
      aria-labelledby={headingId}
      className={`scroll-mt-5 rounded-xl ${drag ? 'bg-info-muted' : ''}`}
    >
      <SectionHeading
        id={headingId}
        title="Attachments"
        count={current.length}
        storageKey={`attachments:${target}:${id}`}
        unmountCollapsed
        showZero
        reveal={Boolean(drag)}
        expandRef={expand}
        action={
          <>
            <Button
              ref={attachButton}
              size="sm"
              variant="secondary"
              icon={<Upload />}
              onClick={() => input.current?.click()}
            >
              Attach
            </Button>
            <input
              ref={input}
              type="file"
              aria-label="Attach files"
              hidden
              multiple
              accept={ATTACHMENT_ACCEPT}
              onChange={(event) => {
                queue(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          </>
        }
      >
        {Boolean(images.length || pendingImages.length || slotCount) && (
          <ul className={gridClass}>
            {Array.from({ length: slotCount }, (_, index) => (
              <li aria-hidden="true" key={index}>
                <DropSlot breathing />
              </li>
            ))}
            {pendingImages.map(renderUpload)}
            {images.map(renderStored)}
          </ul>
        )}
        {Boolean(files.length || pendingFiles.length) && (
          <ul className="mt-3 border-b border-edge">
            {files.map(renderStored)}
            {pendingFiles.map(renderUpload)}
          </ul>
        )}
      </SectionHeading>
      <p role="status" className="sr-only">
        {attachedCount > 0 && `${attachedCount} ${attachedCount === 1 ? 'file' : 'files'} attached`}
      </p>
      <AttachmentDropHighlight target={root} drag={drag} name={name} />
      {viewer}
    </section>
  );
}

function PendingUpload({
  entry,
  onRetry,
  onDismiss,
}: {
  entry: UploadEntry;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { file, delay, error, preview } = entry;
  const image = attachmentTypeOf(file)?.kind === 'IMAGE';
  return (
    <li
      className={`attachment-land min-w-0 ${image ? '' : 'border-t border-edge py-2'}`}
      style={{ '--attachment-delay': `${delay}ms` } as CSSProperties}
    >
      {!image ? (
        <FileRow
          name={file.name}
          size={formatByteSize(file.size)}
          detail={
            error ? (
              <p className="text-label-sm text-error">{error.reason}</p>
            ) : (
              <>
                <p className="text-label-sm text-fg-muted">Uploading</p>
                <div
                  role="progressbar"
                  aria-label={`Uploading ${file.name}`}
                  className="mt-1 h-1 overflow-hidden rounded bg-surface-inset"
                >
                  <div className="attachment-indeterminate h-full bg-info" />
                </div>
              </>
            )
          }
          actions={
            error && (
              <>
                {error.retryable && (
                  <Button size="sm" variant="quiet" onClick={onRetry}>
                    Retry
                  </Button>
                )}
                <Button size="sm" variant="quiet" onClick={onDismiss}>
                  Dismiss
                </Button>
              </>
            )
          }
        />
      ) : error ? (
        <FileTile
          name={file.name}
          size={formatByteSize(file.size)}
          src={preview}
          state="failed"
          reason={error.reason}
          onRetry={error.retryable ? onRetry : undefined}
          onDismiss={onDismiss}
        />
      ) : (
        <FileTile
          name={file.name}
          size={formatByteSize(file.size)}
          src={preview}
          state="uploading"
        />
      )}
      <span role="status" className="sr-only">
        {error && `${file.name} could not be attached. ${error.reason}`}
      </span>
    </li>
  );
}
