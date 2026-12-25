import { describe, expect, it } from 'vitest';
import config from './attachment-types.json' with { type: 'json' };
import {
  type AttachmentType,
  MAX_ATTACHMENT_BYTES,
  MAX_PUBLIC_API_TOTAL_BYTES,
  MAX_SIGNED_UPLOAD_TOTAL_BYTES,
  attachmentKind,
  attachmentTypeForFilename,
  checkAttachmentContent,
  checkUploadCounts,
} from './file-types.js';

const MiB = 1024 * 1024;

describe('the accepted types', () => {
  it('are the agreed list, with its limits', () => {
    expect(
      config.types.map((t) => [t.mimeType, t.kind, t.extensions.join('/'), t.maxBytes / MiB]),
    ).toEqual([
      ['image/png', 'IMAGE', 'png', 10],
      ['image/jpeg', 'IMAGE', 'jpg/jpeg', 10],
      ['image/gif', 'IMAGE', 'gif', 10],
      ['image/webp', 'IMAGE', 'webp', 10],
      ['text/plain', 'TEXT', 'txt/log', 2],
      ['text/markdown', 'TEXT', 'md', 2],
      ['text/csv', 'TEXT', 'csv', 2],
      ['application/json', 'TEXT', 'json', 2],
      ['application/pdf', 'PDF', 'pdf', 10],
    ]);
    expect([config.maxImages, config.maxFiles]).toEqual([5, 3]);
    // Signed uploads (comments, answers, task batches, projects) keep main's
    // 30 MiB; only the public API takes 50 MiB, within its 52 MiB body.
    expect(MAX_SIGNED_UPLOAD_TOTAL_BYTES).toBe(30 * MiB);
    expect(MAX_PUBLIC_API_TOTAL_BYTES).toBe(50 * MiB);
    expect(MAX_ATTACHMENT_BYTES).toBe(10 * MiB);
  });

  it('never include a type a browser could run or can’t show', () => {
    for (const name of ['a.svg', 'a.html', 'a.htm', 'a.xml', 'a.js', 'a.heic', 'a.exe']) {
      expect(attachmentTypeForFilename(name)).toBeUndefined();
    }
  });

  it.each(config.types.flatMap((t) => t.extensions.map((ext) => [ext, t.mimeType] as const)))(
    'reads .%s as %s, in any case',
    (extension, mimeType) => {
      expect(attachmentTypeForFilename(`a.${extension}`)?.mimeType).toBe(mimeType);
      expect(attachmentTypeForFilename(`A.B.${extension.toUpperCase()}`)?.mimeType).toBe(mimeType);
    },
  );

  it('needs an extension', () => {
    for (const name of ['png', 'logs', 'logs.', '']) {
      expect(attachmentTypeForFilename(name)).toBeUndefined();
    }
  });

  // Every type that isn't text is checked by its first bytes, so each needs a signature.
  it.each(config.types.filter((t) => t.kind !== 'TEXT'))(
    'checks $mimeType by its first bytes',
    async (type) => {
      const error = await checkAttachmentContent(
        new Blob(['not this type']),
        type as AttachmentType,
        'File',
      );
      expect(error).toBe(`File is not a valid ${type.extensions[0].toUpperCase()} file`);
    },
  );

  it.each([
    ['image/png', 'IMAGE'],
    ['image/gif', 'IMAGE'],
    ['text/markdown', 'TEXT'],
    ['application/json', 'TEXT'],
    ['application/pdf', 'PDF'],
    ['image/svg+xml', 'FILE'],
    ['application/octet-stream', 'FILE'],
  ])('gives %s the kind %s', (mimeType, kind) => {
    expect(attachmentKind(mimeType)).toBe(kind);
  });
});

describe('checkUploadCounts', () => {
  const image = { mimeType: 'image/png', byteSize: 1 };
  const pdf = { mimeType: 'application/pdf', byteSize: 1 };
  const signed = (files: Array<{ mimeType: string; byteSize: number }>) =>
    checkUploadCounts(files, MAX_SIGNED_UPLOAD_TOTAL_BYTES);

  it('takes five images and three other files', () => {
    expect(signed([...Array(5).fill(image), ...Array(3).fill(pdf)])).toBeNull();
  });

  it('counts a type Orca no longer takes as a file, not an image', () => {
    expect(signed(Array(4).fill({ mimeType: 'image/svg+xml', byteSize: 1 }))).toBe(
      "At most 3 files that aren't images",
    );
  });

  it('refuses a sixth image and a fourth file', () => {
    expect(signed(Array(6).fill(image))).toBe('At most 5 images');
    expect(signed(Array(4).fill(pdf))).toBe("At most 3 files that aren't images");
  });

  it('takes exactly the total it is given and refuses one byte more', () => {
    const tenMiB = { ...pdf, byteSize: 10 * MiB };
    expect(signed([tenMiB, tenMiB, tenMiB])).toBeNull();
    expect(signed([tenMiB, tenMiB, tenMiB, image])).toBe('Attachments may add up to 30 MiB');
    const fifty = [{ ...image, byteSize: 50 * MiB }];
    expect(checkUploadCounts(fifty, MAX_PUBLIC_API_TOTAL_BYTES)).toBeNull();
    expect(checkUploadCounts([...fifty, pdf], MAX_PUBLIC_API_TOTAL_BYTES)).toBe(
      'Attachments may add up to 50 MiB',
    );
  });
});
