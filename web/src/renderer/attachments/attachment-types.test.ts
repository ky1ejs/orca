import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_RULES,
  attachmentTypeOf,
  checkAttachmentSelection,
} from './attachment-types.js';

const MiB = 1024 * 1024;
const file = (name: string, size = 1) => new File([new Uint8Array(size)], name);

describe('attachment types', () => {
  it('match the server’s list', () => {
    const serverRules = JSON.parse(
      readFileSync(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          '../../../../backend/src/attachments/attachment-types.json',
        ),
        'utf-8',
      ),
    );
    expect(ATTACHMENT_RULES).toEqual(serverRules);
  });

  it('accept every extension in the pickers', () => {
    expect(ATTACHMENT_ACCEPT).toBe('.png,.jpg,.jpeg,.gif,.webp,.txt,.log,.md,.csv,.json,.pdf');
  });

  it('read a type from the name, in any case, never from the declared type', () => {
    expect(attachmentTypeOf(file('A.JPEG'))?.mimeType).toBe('image/jpeg');
    expect(attachmentTypeOf(new File(['x'], 'notes', { type: 'text/plain' }))).toBeUndefined();
    expect(attachmentTypeOf(file('logo.svg'))).toBeUndefined();
  });
});

describe('checkAttachmentSelection', () => {
  it('takes five images and three other files', () => {
    const images = ['a.png', 'b.jpg', 'c.gif', 'd.webp', 'e.png'].map((n) => file(n));
    expect(checkAttachmentSelection([...images, file('l.log'), file('r.pdf'), file('d.csv')])).toBe(
      null,
    );
  });

  it.each([
    ['an SVG', [file('logo.svg')], "logo.svg isn't a type Orca takes"],
    ['a HEIC photo', [file('IMG_1.HEIC')], "isn't a type Orca takes"],
    ['an empty file', [file('a.md', 0)], 'a.md is empty.'],
    ['text over 2 MB', [file('a.json', 2 * MiB + 1)], 'a.json is over 2 MB'],
    ['a PDF over 10 MB', [file('a.pdf', 10 * MiB + 1)], 'a.pdf is over 10 MB'],
    ['a sixth image', Array.from({ length: 6 }, () => file('a.png')), 'up to 5 images and 3'],
    ['a fourth file', ['a.txt', 'b.md', 'c.csv', 'd.json'].map((n) => file(n)), 'up to 5 images'],
    [
      'more than 30 MB',
      [...Array.from({ length: 3 }, () => file('a.pdf', 10 * MiB)), file('b.png')],
      'totaling 30 MB or less',
    ],
  ])('refuses %s', (_name, files, message) => {
    expect(checkAttachmentSelection(files)).toContain(message);
  });

  it('takes exactly 30 MB, the signed-upload total', () => {
    const files = Array.from({ length: 3 }, () => file('a.pdf', 10 * MiB));
    expect(ATTACHMENT_RULES.maxSignedUploadTotalBytes).toBe(30 * MiB);
    expect(checkAttachmentSelection(files)).toBeNull();
  });
});
