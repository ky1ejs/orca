/**
 * The attachment types the server accepts, and how many and how large: a copy
 * of backend/src/attachments/attachment-types.json, which is the one list.
 * attachment-types.test.ts fails when they differ, so change both together.
 * The server checks every file again by its name and content; this copy only
 * lets the pickers refuse a file before it is uploaded. The app uploads only
 * through signed uploads, so its pickers hold a selection to
 * maxSignedUploadTotalBytes (30 MiB); maxPublicApiTotalBytes is the public
 * API's and is kept here only so the copy matches.
 */
export const ATTACHMENT_RULES = {
  maxImages: 5,
  maxFiles: 3,
  maxSignedUploadTotalBytes: 31457280,
  maxPublicApiTotalBytes: 52428800,
  types: [
    { mimeType: 'image/png', kind: 'IMAGE', extensions: ['png'], maxBytes: 10485760 },
    { mimeType: 'image/jpeg', kind: 'IMAGE', extensions: ['jpg', 'jpeg'], maxBytes: 10485760 },
    { mimeType: 'image/gif', kind: 'IMAGE', extensions: ['gif'], maxBytes: 10485760 },
    { mimeType: 'image/webp', kind: 'IMAGE', extensions: ['webp'], maxBytes: 10485760 },
    { mimeType: 'text/plain', kind: 'TEXT', extensions: ['txt', 'log'], maxBytes: 2097152 },
    { mimeType: 'text/markdown', kind: 'TEXT', extensions: ['md'], maxBytes: 2097152 },
    { mimeType: 'text/csv', kind: 'TEXT', extensions: ['csv'], maxBytes: 2097152 },
    { mimeType: 'application/json', kind: 'TEXT', extensions: ['json'], maxBytes: 2097152 },
    { mimeType: 'application/pdf', kind: 'PDF', extensions: ['pdf'], maxBytes: 10485760 },
  ],
};

type AttachmentType = (typeof ATTACHMENT_RULES.types)[number];

/** For a file input's `accept`: every accepted extension, such as ".png,.jpg". */
export const ATTACHMENT_ACCEPT = ATTACHMENT_RULES.types
  .flatMap((t) => t.extensions)
  .map((ext) => '.' + ext)
  .join(',');

const MiB = 1024 * 1024;

/** The type a file's name gives it, compared without case, as the server reads it. */
export function attachmentTypeOf(file: { name: string }): AttachmentType | undefined {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  return ATTACHMENT_RULES.types.find((t) => extension && t.extensions.includes(extension));
}

/**
 * Why the server would refuse these files as one upload, or null. Checks each
 * file's name and size, then the counts and the total.
 */
export function checkAttachmentSelection(files: File[]): string | null {
  let images = 0;
  for (const file of files) {
    const type = attachmentTypeOf(file);
    if (!type) {
      return `${file.name} isn't a type Orca takes. Choose images (PNG, JPEG, GIF, WebP), text, Markdown, CSV, JSON or PDF files.`;
    }
    if (!file.size) return `${file.name} is empty.`;
    if (file.size > type.maxBytes) {
      return `${file.name} is over ${type.maxBytes / MiB} MB, the limit for this type.`;
    }
    if (type.kind === 'IMAGE') images++;
  }
  const { maxImages, maxFiles, maxSignedUploadTotalBytes } = ATTACHMENT_RULES;
  if (images > maxImages || files.length - images > maxFiles) {
    return `Choose up to ${maxImages} images and ${maxFiles} other files at a time.`;
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > maxSignedUploadTotalBytes) {
    return `Choose files totaling ${maxSignedUploadTotalBytes / MiB} MB or less.`;
  }
  return null;
}
