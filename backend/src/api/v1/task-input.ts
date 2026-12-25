import { TaskPriority } from '../../__generated__/prisma/client.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  attachmentTypeForFilename,
  checkAttachmentContent,
  MAX_PUBLIC_API_TOTAL_BYTES,
  checkUploadCounts,
  unacceptedTypeMessage,
} from '../../attachments/file-types.js';

/** The JSON in the request's `task` part. */
export const taskInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50_000).nullish(),
  priority: z.enum(TaskPriority).optional(),
  projectId: z.string().min(1).nullish(),
  labelIds: z.array(z.string().min(1)).max(20).optional(),
  externalUserRef: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/, 'Use 1-128 letters, digits, "-" or "_"')
    .nullish(),
});

interface ValidatedAttachment {
  /** The uploaded file, passed to storage as is rather than copied. */
  file: File;
  mimeType: string;
  /** Orca's own name; the uploader's filename is never stored. */
  filename: string;
}

/**
 * Checks every file sent to the public API, in order, then the counts and the
 * total (attachment-types.json). A file's type comes from its filename's
 * extension and is checked against its content. Bun (checked on 1.4.4 and
 * 1.4.5) sets a multipart file's type from that extension, or else from an
 * image's first bytes, never from the part's Content-Type header, so the
 * declared type can't be relied on and isn't read. Returns the first error
 * message, if any.
 */
export async function validateAttachments(files: File[]): Promise<ValidatedAttachment[] | string> {
  const attachments: ValidatedAttachment[] = [];
  for (const [index, file] of files.entries()) {
    const label = `Attachment ${index + 1}`;
    const type = attachmentTypeForFilename(file.name);
    if (!type) return unacceptedTypeMessage(label);
    const error = await checkAttachmentContent(file, type, label);
    if (error) return error;
    attachments.push({
      file,
      mimeType: type.mimeType,
      filename: `attachment-${index + 1}.${type.extensions[0]}`,
    });
  }
  return (
    checkUploadCounts(
      attachments.map((a) => ({ mimeType: a.mimeType, byteSize: a.file.size })),
      MAX_PUBLIC_API_TOTAL_BYTES,
    ) ?? attachments
  );
}

/**
 * SHA-256 of a request's task JSON and files (type, size and contents), so a
 * reused Idempotency-Key with a different request can be refused. Files are
 * hashed as streams, without another copy in memory.
 */
export async function requestFingerprint(taskJson: string, files: File[]): Promise<string> {
  const hash = createHash('sha256');
  hash.update(`task:${taskJson.length}:`).update(taskJson);
  for (const file of files) {
    hash.update(`\nfile:${file.type}:${file.size}:`);
    const reader = file.stream().getReader();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      hash.update(chunk.value);
    }
  }
  return hash.digest('hex');
}

/** Idempotency keys are 1-100 printable ASCII characters. */
export function isValidIdempotencyKey(key: string | null): key is string {
  return key !== null && /^[\x21-\x7e]{1,100}$/.test(key);
}
