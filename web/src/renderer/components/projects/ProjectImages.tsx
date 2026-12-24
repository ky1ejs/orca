import { useState } from 'react';
import { TaskAttachments } from '../tasks/TaskAttachments.js';
import { ImagePicker, useImagePicker } from '../ImagePicker.js';
import { createProjectUploader, removeImage } from '../../graphql/uploads.js';
import { fetchAttachment } from '../../graphql/client.js';
import type { ProjectQuery } from '../../graphql/__generated__/generated.js';

export function ProjectImages({
  id,
  attachments,
  refresh,
}: {
  id: string;
  attachments: NonNullable<ProjectQuery['project']>['attachments'];
  refresh: () => void;
}) {
  const picker = useImagePicker();
  const [upload] = useState(createProjectUploader);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError('Attachment request failed. Retry, or remove and reselect an expired upload.');
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return (
    <section className="my-4 text-body-sm">
      <TaskAttachments attachments={attachments} />
      {attachments.map((a) => (
        <div className="flex flex-wrap gap-3 break-all" key={a.id}>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const link = document.createElement('a');
                link.href = URL.createObjectURL(await fetchAttachment(a.id));
                link.download = a.filename;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 30000);
              })
            }
          >
            Download {a.filename}
          </button>
          <button
            disabled={busy}
            onClick={() => void run(() => navigator.clipboard.writeText(a.reference))}
          >
            Copy link
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm('Remove ' + a.filename + '?'))
                void run(async () => {
                  await removeImage(a.id);
                });
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <ImagePicker picker={picker} disabled={busy} />
      {!!picker.files.length && (
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              for (const file of picker.files) {
                await upload(id, file);
                picker.remove(0);
              }
              picker.clear();
            })
          }
        >
          {busy ? 'Uploading…' : 'Upload to project'}
        </button>
      )}
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
    </section>
  );
}
