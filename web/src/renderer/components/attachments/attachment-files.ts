import { AttachmentKind } from '../../graphql/__generated__/generated.js';
import { fetchAttachment } from '../../graphql/client.js';
import { getPlatform } from '../../platform/usePlatform.js';

export interface AttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  kind: AttachmentKind;
  byteSize: number;
  reference?: string;
}

export function isImage(attachment: AttachmentItem) {
  return attachment.kind === AttachmentKind.Image;
}

export function formatByteSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const fileTypes: Record<string, string> = {
  'text/plain': 'Text',
  'text/markdown': 'Markdown',
  'text/csv': 'CSV',
  'application/json': 'JSON',
  'application/pdf': 'PDF',
};

export function fileType(mimeType: string) {
  return fileTypes[mimeType] ?? 'File';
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

export async function downloadAttachment(attachment: AttachmentItem, blob?: Blob) {
  await saveBlob(blob ?? (await fetchAttachment(attachment.id)), attachment.filename);
}
