import { describe, expect, it } from 'vitest';
import {
  isValidIdempotencyKey,
  requestFingerprint,
  taskInputSchema,
  validateAttachments,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_BYTES,
} from './task-input.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);

describe('taskInputSchema', () => {
  it('accepts a full task and trims the title', () => {
    const result = taskInputSchema.parse({
      title: '  Bug report: crash  ',
      description: 'text',
      priority: 'HIGH',
      labelIds: ['l1'],
      externalUserRef: 'a1B2-c3_d4',
    });
    expect(result.title).toBe('Bug report: crash');
  });

  it.each([
    ['a blank title', { title: '   ' }],
    ['a long title', { title: 'x'.repeat(201) }],
    ['an unknown priority', { title: 't', priority: 'SOON' }],
    ['an unknown field', { title: 't', status: 'DONE' }],
    ['an externalUserRef with other characters', { title: 't', externalUserRef: 'a b' }],
    ['too many labels', { title: 't', labelIds: Array.from({ length: 21 }, (_, i) => `l${i}`) }],
  ])('rejects %s', (_name, input) => {
    expect(taskInputSchema.safeParse(input).success).toBe(false);
  });

  it('counts the title in characters, not UTF-16 units', () => {
    // Each emoji is two UTF-16 units, so this is 400 units but 200 characters.
    expect(taskInputSchema.safeParse({ title: '\u{1F41B}'.repeat(200) }).success).toBe(true);
    expect(taskInputSchema.safeParse({ title: '\u{1F41B}'.repeat(201) }).success).toBe(false);
  });
});

describe('validateAttachments', () => {
  const png = (name = 'a.png') => new File([PNG], name, { type: 'image/png' });
  const text = (body: BlobPart, type = 'text/plain; charset=utf-8', name = 'logs.txt') =>
    new File([body], name, { type });

  it('accepts a PNG and a JPEG and names them itself', async () => {
    expect(
      await validateAttachments([
        png('../../etc/passwd'),
        new File([JPEG], 'x', { type: 'image/jpeg' }),
      ]),
    ).toMatchObject([
      { mimeType: 'image/png', filename: 'attachment-1.png' },
      { mimeType: 'image/jpeg', filename: 'attachment-2.jpg' },
    ]);
  });

  it('accepts five images and one UTF-8 text file, stored as text/plain', async () => {
    const files = [...Array.from({ length: 5 }, () => png()), text('ok ✓\nnext line\n')];
    const result = await validateAttachments(files);
    expect(result).toHaveLength(6);
    expect((result as Array<{ mimeType: string }>)[5]).toMatchObject({
      mimeType: 'text/plain',
      filename: 'attachment-6.txt',
    });
  });

  it.each([
    ['a sixth image', Array.from({ length: 6 }, () => png()), 'At most 5 image attachments'],
    ['a second text file', [text('a'), text('b')], 'At most 1 text file (.txt or .log)'],
  ])('refuses %s', async (_name, files, message) => {
    expect(await validateAttachments(files)).toBe(message);
  });

  it('accepts a text file named .log, as Bun types it text/plain', async () => {
    expect(
      await validateAttachments([text('log\n', 'text/plain;charset=utf-8', 'App.LOG')]),
    ).toMatchObject([{ mimeType: 'text/plain', filename: 'attachment-1.txt' }]);
  });

  it('keeps tab, line feed and carriage return', async () => {
    expect(await validateAttachments([text('a\tb\r\nc\n')])).toHaveLength(1);
  });

  it('says a type comes from the filename when the file has none', async () => {
    expect(await validateAttachments([text('log', '', 'bugreport')])).toBe(
      "Attachment 1 isn't a type Orca accepts (its filename gives it no type). Send PNG or " +
        'JPEG images and at most one text file with a name ending .txt or .log: Orca takes ' +
        "each file's type from its filename, not from its Content-Type",
    );
  });

  it.each([
    ['another type', new File([PNG], 'a.svg', { type: 'image/svg+xml' }), 'makes it image/svg+xml'],
    ['text as another type', text('log', 'text/html'), 'makes it text/html'],
    ['text/plain with another name', text('log', 'text/plain', 'app.conf'), 'makes it text/plain'],
    ['an empty file', new File([], 'a.png', { type: 'image/png' }), 'is empty'],
    ['an empty text file', text(''), 'is empty'],
    [
      'bytes that are not a PNG',
      new File([JPEG], 'a.png', { type: 'image/png' }),
      'not a valid PNG',
    ],
    [
      'an image over 10 MB',
      new File([new Uint8Array(MAX_IMAGE_ATTACHMENT_BYTES + 1)], 'a.png', { type: 'image/png' }),
      'over 10 MB',
    ],
    ['text over 2 MB', text('x'.repeat(MAX_TEXT_ATTACHMENT_BYTES + 1)), 'over 2 MB'],
    ['text that is not UTF-8', text(new Uint8Array([0x6c, 0x6f, 0x67, 0xff])), 'not valid UTF-8'],
    ['text cut mid-character', text(new Uint8Array([0xe2, 0x9c])), 'not valid UTF-8'],
    ['text with a NUL byte', text('a\u0000b'), 'contains U+0000 on line 1'],
    // An OSC 8 hyperlink, then a screen clear: terminal escapes start with ESC.
    ['a terminal escape', text('ok\n\u001b]8;;https://x.example\u001b\\hi'), 'U+001B on line 2'],
    ['DEL', text('a\u007f'), 'contains U+007F'],
    // C1 controls: xterm.js reads U+009B as CSI and U+009D as OSC, like ESC [ and ESC ].
    ['a C1 CSI', text('ok\n\u009b2J'), 'U+009B on line 2'],
    ['a C1 OSC', text('\u009d8;;https://x.example\u009chi'), 'contains U+009D'],
    ['a C1 next line', text('a\u0085b'), 'contains U+0085'],
    ['a form feed', text('a\fb'), 'contains U+000C'],
    ['a right-to-left override', text('a\n\nfile\u202Etxt.exe'), 'U+202E on line 3'],
    ['a bidi isolate', text('\u2066x\u2069'), 'contains U+2066'],
  ])('refuses %s', async (_name, file, message) => {
    expect(await validateAttachments([file])).toContain(message);
  });

  it('accepts text just past the C1 controls', async () => {
    expect(await validateAttachments([text('caf\u00e9\u00a0\u00ff \u2713')])).toHaveLength(1);
  });

  it('accepts text of exactly 2 MB', async () => {
    expect(await validateAttachments([text('x'.repeat(MAX_TEXT_ATTACHMENT_BYTES))])).toHaveLength(
      1,
    );
  });
});

describe('isValidIdempotencyKey', () => {
  it('takes 1-100 printable ASCII characters', () => {
    expect(isValidIdempotencyKey('cut-bug-report:3f9a')).toBe(true);
    expect(isValidIdempotencyKey(null)).toBe(false);
    expect(isValidIdempotencyKey('')).toBe(false);
    expect(isValidIdempotencyKey('has space')).toBe(false);
    expect(isValidIdempotencyKey('x'.repeat(101))).toBe(false);
  });
});

describe('requestFingerprint', () => {
  const file = (bytes: number[], type = 'image/png') =>
    new File([new Uint8Array(bytes)], 'f', { type });

  it('is the same for the same request', async () => {
    expect(await requestFingerprint('{"title":"a"}', [file([1, 2])])).toBe(
      await requestFingerprint('{"title":"a"}', [file([1, 2])]),
    );
  });

  it('changes with the task JSON, file contents, type or count', async () => {
    const base = await requestFingerprint('{"title":"a"}', [file([1, 2])]);
    expect(await requestFingerprint('{"title":"b"}', [file([1, 2])])).not.toBe(base);
    expect(await requestFingerprint('{"title":"a"}', [file([1, 3])])).not.toBe(base);
    expect(await requestFingerprint('{"title":"a"}', [file([1, 2], 'image/jpeg')])).not.toBe(base);
    expect(await requestFingerprint('{"title":"a"}', [])).not.toBe(base);
  });
});
