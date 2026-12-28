import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { ATTACHMENT_RULES } from '../../attachments/attachment-types.js';
import { fetchAttachmentResponse } from '../../graphql/client.js';
import { Button } from '../ui/Button.js';
import { saveAttachmentBlob } from './attachment-files.js';

type File = { name: string; blob: Blob; imageUrl?: string };

export function LinkedAttachmentPage({ id }: { id: string }) {
  const [file, setFile] = useState<File>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let imageUrl: string | undefined;
    async function load() {
      try {
        const response = await fetchAttachmentResponse(id, controller.signal);
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const disposition = response.headers.get('Content-Disposition') ?? '';
        const name = /filename="([\w.-]+)"/.exec(disposition)?.[1] ?? 'attachment';
        const image = ATTACHMENT_RULES.types.some(
          ({ kind, mimeType }) => kind === 'IMAGE' && blob.type === mimeType,
        );
        if (image && disposition.startsWith('inline;')) imageUrl = URL.createObjectURL(blob);
        setFile({ name, blob, imageUrl });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [id]);

  return (
    <main className="mx-auto max-w-5xl space-y-4 px-5 py-8 text-fg">
      <a className="focus-ring text-label-md text-fg-secondary hover:underline" href="/">
        Orca
      </a>
      <h1 className="break-words text-heading-lg">{file?.name ?? 'Attachment'}</h1>
      {failed && <p role="alert">Attachment unavailable.</p>}
      {!file && !failed && <p role="status">Loading attachment…</p>}
      {file?.imageUrl && (
        <img
          src={file.imageUrl}
          alt={file.name}
          className="max-h-[75dvh] max-w-full object-contain"
        />
      )}
      {file && (
        <Button
          icon={<Download />}
          onClick={() => void saveAttachmentBlob(file.blob, file.name).catch(() => setFailed(true))}
        >
          Download
        </Button>
      )}
    </main>
  );
}
