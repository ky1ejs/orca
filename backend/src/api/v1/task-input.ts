import { TaskPriority } from '../../__generated__/prisma/client.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { TEXT_ATTACHMENT_MIME_TYPE } from '../../attachments/storage.js';

/** Screenshots and other images a task, comment or answer may take at once. */
export const MAX_IMAGE_ATTACHMENTS = 5;
/** Plain-text files, such as an app's log, a task may carry. */
const MAX_TEXT_ATTACHMENTS = 1;
export const MAX_ATTACHMENTS_PER_TASK = MAX_IMAGE_ATTACHMENTS + MAX_TEXT_ATTACHMENTS;
/** The error for a request over MAX_ATTACHMENTS_PER_TASK, which states both limits. */
export const TOO_MANY_ATTACHMENTS_MESSAGE = `At most ${MAX_IMAGE_ATTACHMENTS} images and ${MAX_TEXT_ATTACHMENTS} text file`;
export const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_BYTES = 2 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const FILE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' };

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

const SIGNATURE_BYTES = 8;

function startsWith(data: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, i) => data[i] === byte);
}

/** The filenames Orca reads as a text file, such as `logs.txt` or `app.log`. */
const TEXT_FILENAME = /\.(txt|log)$/i;

/**
 * Characters a text attachment may not hold: C0 controls other than tab, LF
 * and CR, DEL, the C1 controls (U+0080 to U+009F) and the bidirectional
 * overrides and isolates. Terminal escapes and bidi controls can make a log
 * mislead whoever views it in a terminal, such as a developer's `cat` or an
 * agent's terminal pane. C1 counts because xterm.js reads U+009B as CSI and
 * U+009D as OSC, the same escapes as their 7-bit ESC forms.
 */
const UNSAFE_TEXT_CHARACTER =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

function codePoint(char: string): string {
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Checks an uploaded text file: 1 byte to 2 MB of valid UTF-8 with no unsafe
 * character, whatever charset it declares. Reads the whole file.
 */
async function validateTextAttachment(
  file: File,
  index: number,
): Promise<ValidatedAttachment | string> {
  const name = `Attachment ${index + 1}`;
  if (file.size === 0) return `${name} is empty`;
  if (file.size > MAX_TEXT_ATTACHMENT_BYTES) return `${name} is over 2 MB`;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return `${name} is not valid UTF-8`;
  }
  const unsafe = UNSAFE_TEXT_CHARACTER.exec(text);
  if (unsafe) {
    const line = text.slice(0, unsafe.index).split('\n').length;
    return (
      `${name} contains ${codePoint(unsafe[0])} on line ${line}. A text file may not hold ` +
      'control characters other than tab, line feed and carriage return (C1 controls, ' +
      'U+0080 to U+009F, among them) or bidirectional formatting characters (U+202A to ' +
      'U+202E, U+2066 to U+2069)'
    );
  }
  return { file, mimeType: TEXT_ATTACHMENT_MIME_TYPE, filename: `attachment-${index + 1}.txt` };
}

/** Says what was wrong with a file's type and what Orca accepts. */
function unacceptedTypeMessage(index: number, mimeType: string): string {
  const got = mimeType ? `its filename makes it ${mimeType}` : 'its filename gives it no type';
  return (
    `Attachment ${index + 1} isn't a type Orca accepts (${got}). Send PNG or JPEG images ` +
    "and at most one text file with a name ending .txt or .log: Orca takes each file's " +
    'type from its filename, not from its Content-Type'
  );
}

/**
 * Checks an uploaded image: a PNG or JPEG, by its type and its first bytes,
 * from 1 byte to 10 MB. Reads only the first bytes. Signed uploads (projects,
 * tasks, comments and answers, through `prepareAttachmentUpload`) call this
 * directly when they are claimed, so a text file never reaches them. Returns an error message for anything else.
 */
export async function validateImageAttachment(
  file: File,
  index: number,
): Promise<ValidatedAttachment | string> {
  const mimeType = file.type.split(';')[0].trim().toLowerCase();
  const extension = FILE_EXTENSIONS[mimeType];
  if (!extension) return `Attachment ${index + 1} must be image/png or image/jpeg`;
  if (file.size === 0) return `Attachment ${index + 1} is empty`;
  if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) return `Attachment ${index + 1} is over 10 MB`;

  const head = new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer());
  const signature = mimeType === 'image/png' ? PNG_SIGNATURE : JPEG_SIGNATURE;
  if (!startsWith(head, signature)) {
    return `Attachment ${index + 1} is not a valid ${extension.toUpperCase()} file`;
  }
  return { file, mimeType, filename: `attachment-${index + 1}.${extension}` };
}

/**
 * Checks a file sent to the public API: an image as validateImageAttachment
 * does, or a `text/plain` file named `.txt` or `.log`, checked as text.
 * Returns an error message for anything else.
 */
async function validateAttachment(
  file: File,
  index: number,
): Promise<ValidatedAttachment | string> {
  // Bun (checked on 1.4.4) sets a multipart file's type from its filename's
  // extension, or else from an image's first bytes, not from the part's
  // Content-Type header. So a text file is recognised by its name, and the
  // image signature is checked whatever the type says.
  const mimeType = file.type.split(';')[0].trim().toLowerCase();
  if (mimeType === TEXT_ATTACHMENT_MIME_TYPE && TEXT_FILENAME.test(file.name)) {
    return validateTextAttachment(file, index);
  }
  if (!FILE_EXTENSIONS[mimeType]) return unacceptedTypeMessage(index, mimeType);
  return validateImageAttachment(file, index);
}

/**
 * Checks every uploaded file in order, then the counts: at most 5 images and
 * 1 text file. Returns the first error message, if any.
 */
export async function validateAttachments(files: File[]): Promise<ValidatedAttachment[] | string> {
  const attachments: ValidatedAttachment[] = [];
  for (const [index, file] of files.entries()) {
    const result = await validateAttachment(file, index);
    if (typeof result === 'string') return result;
    attachments.push(result);
  }
  const textCount = attachments.filter((a) => a.mimeType === TEXT_ATTACHMENT_MIME_TYPE).length;
  if (textCount > MAX_TEXT_ATTACHMENTS) {
    return `At most ${MAX_TEXT_ATTACHMENTS} text file (.txt or .log)`;
  }
  if (attachments.length - textCount > MAX_IMAGE_ATTACHMENTS) {
    return `At most ${MAX_IMAGE_ATTACHMENTS} image attachments`;
  }
  return attachments;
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
