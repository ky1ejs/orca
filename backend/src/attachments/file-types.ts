import config from './attachment-types.json' with { type: 'json' };

/**
 * How Orca treats an attachment (GraphQL's AttachmentKind). IMAGE is shown
 * inline; every other kind is only ever downloaded. TEXT is returned to agents
 * as text and PDF as a file. FILE is any other stored type, such as a row
 * older than these rules.
 */
export const AttachmentKind = { Image: 'IMAGE', Text: 'TEXT', Pdf: 'PDF', File: 'FILE' } as const;
export type AttachmentKind = (typeof AttachmentKind)[keyof typeof AttachmentKind];

/** A type Orca accepts, from `attachment-types.json`. */
export interface AttachmentType {
  mimeType: string;
  kind: Exclude<AttachmentKind, 'FILE'>;
  /** Lower case, without the dot. The first is the one Orca names its own copies with. */
  extensions: readonly string[];
  maxBytes: number;
}

/**
 * Every type Orca accepts, in every place that takes attachments: the public
 * API, signed uploads for tasks, comments, decision answers and projects, and
 * MCP. `attachment-types.json` is the one list; the desktop app keeps a copy
 * (web/src/renderer/attachments/attachment-types.ts) that its tests compare
 * with it.
 */
const ATTACHMENT_TYPES = config.types as readonly AttachmentType[];
/** Images one upload may carry: a task from the public API, a comment, an answer or a task batch. */
export const MAX_IMAGES_PER_UPLOAD = config.maxImages;
/** Files that aren't images one upload may carry. */
export const MAX_FILES_PER_UPLOAD = config.maxFiles;
export const MAX_ATTACHMENTS_PER_UPLOAD = MAX_IMAGES_PER_UPLOAD + MAX_FILES_PER_UPLOAD;
/**
 * The most bytes one signed upload's files may add up to: a comment, a
 * decision answer, a task batch (attachUploadedImages) or a project's files,
 * and so the desktop app's pickers. 30 MiB, as before file types (decision 0026).
 */
export const MAX_SIGNED_UPLOAD_TOTAL_BYTES = config.maxSignedUploadTotalBytes;
/**
 * The most bytes one public API request's files may add up to. 50 MiB, so
 * its 52 MiB body limit stays where it was (decision 0026).
 */
export const MAX_PUBLIC_API_TOTAL_BYTES = config.maxPublicApiTotalBytes;
/** The largest single file of any type. */
export const MAX_ATTACHMENT_BYTES = Math.max(...ATTACHMENT_TYPES.map((t) => t.maxBytes));

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** First bytes each type that isn't text must start with; null matches any byte. */
const SIGNATURES: Record<string, Array<Array<number | null>>> = {
  'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  'image/gif': [ascii('GIF87a'), ascii('GIF89a')],
  // RIFF, the file's length, then WEBP.
  'image/webp': [[...ascii('RIFF'), null, null, null, null, ...ascii('WEBP')]],
  'application/pdf': [ascii('%PDF-')],
};
const SIGNATURE_BYTES = 12;

/** The accepted extensions, as a list for messages: ".png, .jpg, … or .pdf". */
const ACCEPTED_EXTENSIONS = ATTACHMENT_TYPES.flatMap((t) => t.extensions).map((ext) => '.' + ext);

function listed(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items.at(-1)}` : items[0];
}

/** "10 MiB", "2 MiB" or "30 MiB": every limit here is whole MiB. */
export function formatMiB(bytes: number): string {
  return `${bytes / 1024 / 1024} MiB`;
}

/** The type a filename's extension names, compared without case, if Orca accepts it. */
export function attachmentTypeForFilename(filename: string): AttachmentType | undefined {
  const match = /\.([^.]+)$/.exec(filename);
  const extension = match?.[1].toLowerCase();
  return ATTACHMENT_TYPES.find((type) => extension && type.extensions.includes(extension));
}

export function attachmentKind(mimeType: string): AttachmentKind {
  return ATTACHMENT_TYPES.find((type) => type.mimeType === mimeType)?.kind ?? 'FILE';
}

function isImageAttachment(mimeType: string): boolean {
  return attachmentKind(mimeType) === 'IMAGE';
}

/** Says a file's name gives no type Orca takes, and what it does take. */
export function unacceptedTypeMessage(label: string): string {
  return (
    `${label} isn't a type Orca accepts. Name it with one of ${listed(ACCEPTED_EXTENSIONS)}: ` +
    "Orca takes each file's type from its filename's extension and checks it against the " +
    "file's content, never from its Content-Type"
  );
}

/**
 * Characters a text file may not hold: C0 controls other than tab, LF and CR,
 * DEL, the C1 controls (U+0080 to U+009F) and the bidirectional overrides and
 * isolates. Terminal escapes and bidi controls can make a file mislead whoever
 * views it in a terminal, such as a developer's `cat` or an agent's terminal
 * pane. C1 counts because xterm.js reads U+009B as CSI and U+009D as OSC, the
 * same escapes as their 7-bit ESC forms.
 */
const UNSAFE_TEXT_CHARACTER =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

function codePoint(char: string): string {
  return `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

async function checkText(file: Blob, label: string): Promise<string | null> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return `${label} is not valid UTF-8`;
  }
  const unsafe = UNSAFE_TEXT_CHARACTER.exec(text);
  if (!unsafe) return null;
  const line = text.slice(0, unsafe.index).split('\n').length;
  return (
    `${label} contains ${codePoint(unsafe[0])} on line ${line}. A text file may not hold ` +
    'control characters other than tab, line feed and carriage return (C1 controls, ' +
    'U+0080 to U+009F, among them) or bidirectional formatting characters (U+202A to ' +
    'U+202E, U+2066 to U+2069)'
  );
}

/**
 * Checks a file's content against the type its name gave it: its size, then
 * for text the whole file as UTF-8 with no unsafe character, and for every
 * other type its first bytes. Returns an error message naming `label`, or null.
 */
export async function checkAttachmentContent(
  file: Blob,
  type: AttachmentType,
  label: string,
): Promise<string | null> {
  if (file.size === 0) return `${label} is empty`;
  if (file.size > type.maxBytes) return `${label} is over ${formatMiB(type.maxBytes)}`;
  if (type.kind === 'TEXT') return checkText(file, label);
  const head = new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer());
  const matches = SIGNATURES[type.mimeType].some((signature) =>
    signature.every((byte, i) => byte === null || head[i] === byte),
  );
  return matches ? null : `${label} is not a valid ${type.extensions[0].toUpperCase()} file`;
}

/**
 * Counts files by kind, for the per-upload limits, and checks their total
 * against `maxTotalBytes`: MAX_SIGNED_UPLOAD_TOTAL_BYTES or
 * MAX_PUBLIC_API_TOTAL_BYTES. Returns an error message, or null.
 */
export function checkUploadCounts(
  files: Array<{ mimeType: string; byteSize: number }>,
  maxTotalBytes: number,
) {
  const images = files.filter((f) => isImageAttachment(f.mimeType)).length;
  if (images > MAX_IMAGES_PER_UPLOAD) return `At most ${MAX_IMAGES_PER_UPLOAD} images`;
  if (files.length - images > MAX_FILES_PER_UPLOAD) {
    return `At most ${MAX_FILES_PER_UPLOAD} files that aren't images`;
  }
  if (files.reduce((sum, f) => sum + f.byteSize, 0) > maxTotalBytes) {
    return `Attachments may add up to ${formatMiB(maxTotalBytes)}`;
  }
  return null;
}
