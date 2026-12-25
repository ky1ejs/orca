import { describe, expect, it } from 'vitest';
import {
  isValidIdempotencyKey,
  requestFingerprint,
  taskInputSchema,
  validateAttachments,
} from './task-input.js';

const MiB = 1024 * 1024;
const bytes = (text: string) => new TextEncoder().encode(text);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const GIF = bytes('GIF89a\x01\x00');
const GIF87 = bytes('GIF87a\x01\x00');
const WEBP = bytes('RIFF\x10\x00\x00\x00WEBPVP8 ');
const PDF = bytes('%PDF-1.7\n%\n');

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
  // The declared type is never read, so most files here declare a wrong one.
  const file = (body: BlobPart, name: string, type = 'application/octet-stream') =>
    new File([body], name, { type });
  const png = (name = 'a.png') => file(PNG, name, 'image/png');
  const text = (body: BlobPart, name = 'logs.txt') => file(body, name, 'text/plain');
  const sized = (head: Uint8Array, size: number, name: string) => {
    const body = new Uint8Array(size);
    body.set(head);
    return file(body, name);
  };

  it.each([
    ['shot.png', PNG, 'image/png', 'attachment-1.png'],
    ['shot.jpg', JPEG, 'image/jpeg', 'attachment-1.jpg'],
    ['SHOT.JPEG', JPEG, 'image/jpeg', 'attachment-1.jpg'],
    ['anim.gif', GIF, 'image/gif', 'attachment-1.gif'],
    ['old.gif', GIF87, 'image/gif', 'attachment-1.gif'],
    ['shot.webp', WEBP, 'image/webp', 'attachment-1.webp'],
    ['logs.txt', bytes('ok\n'), 'text/plain', 'attachment-1.txt'],
    ['App.LOG', bytes('ok\n'), 'text/plain', 'attachment-1.txt'],
    ['notes.md', bytes('# Notes\n'), 'text/markdown', 'attachment-1.md'],
    ['rows.csv', bytes('a,b\n1,2\n'), 'text/csv', 'attachment-1.csv'],
    ['state.json', bytes('{"a":1}'), 'application/json', 'attachment-1.json'],
    ['report.pdf', PDF, 'application/pdf', 'attachment-1.pdf'],
  ])('takes %s as %s by its extension and content', async (name, body, mimeType, filename) => {
    expect(await validateAttachments([file(body, name)])).toMatchObject([{ mimeType, filename }]);
  });

  it('names files itself, whatever the uploader called them', async () => {
    expect(
      await validateAttachments([png('../../etc/passwd.png'), text('x', 'a.log')]),
    ).toMatchObject([{ filename: 'attachment-1.png' }, { filename: 'attachment-2.txt' }]);
  });

  it('accepts five images and three other files', async () => {
    const files = [
      ...Array.from({ length: 5 }, () => png()),
      text('ok ✓\nnext line\n'),
      file(PDF, 'a.pdf'),
      file('{}', 'a.json'),
    ];
    expect(await validateAttachments(files)).toHaveLength(8);
  });

  it.each([
    ['a sixth image', Array.from({ length: 6 }, () => png()), 'At most 5 images'],
    [
      'a fourth file',
      [text('a'), text('b'), text('c'), file(PDF, 'd.pdf')],
      "At most 3 files that aren't images",
    ],
  ])('refuses %s', async (_name, files, message) => {
    expect(await validateAttachments(files)).toBe(message);
  });

  it('refuses files over 50 MiB together, though each is within its limit', async () => {
    const images = ['1', '2', '3', '4', '5'].map((n) => sized(PNG, 10 * MiB, `${n}.png`));
    expect(await validateAttachments([...images, file(PDF, 'a.pdf')])).toBe(
      'Attachments may add up to 50 MiB',
    );
    expect(await validateAttachments(images)).toHaveLength(5);
  });

  it('keeps tab, line feed and carriage return', async () => {
    expect(await validateAttachments([text('a\tb\r\nc\n')])).toHaveLength(1);
  });

  it('says a type comes from the filename when the file has none', async () => {
    expect(await validateAttachments([text('log', 'bugreport')])).toBe(
      "Attachment 1 isn't a type Orca accepts. Name it with one of .png, .jpg, .jpeg, .gif, " +
        ".webp, .txt, .log, .md, .csv, .json or .pdf: Orca takes each file's type from its " +
        "filename's extension and checks it against the file's content, never from its Content-Type",
    );
  });

  it.each([
    // SVG can carry script; browsers can't show HEIC; HTML would render.
    ['SVG', file('<svg/>', 'a.svg', 'image/svg+xml'), "isn't a type Orca accepts"],
    ['HEIC', file(PNG, 'a.heic', 'image/heic'), "isn't a type Orca accepts"],
    ['HTML', file('<p>', 'a.html', 'text/html'), "isn't a type Orca accepts"],
    ['another text name', text('log', 'app.conf'), "isn't a type Orca accepts"],
    ['a name that is only an extension dot', text('log', 'logs.'), "isn't a type Orca accepts"],
    ['an empty image', file(new Uint8Array(), 'a.png'), 'is empty'],
    ['an empty text file', text(''), 'is empty'],
    // A declared type that matches the name doesn't help bytes that don't.
    ['JPEG bytes named .png', file(JPEG, 'a.png', 'image/png'), 'not a valid PNG'],
    ['PNG bytes named .jpg', file(PNG, 'a.jpg', 'image/jpeg'), 'not a valid JPG'],
    ['PNG bytes named .gif', file(PNG, 'a.gif'), 'not a valid GIF'],
    ['RIFF that is not WebP', file(bytes('RIFF\x10\x00\x00\x00WAVEfmt '), 'a.webp'), 'WEBP'],
    ['a PNG named .pdf', file(PNG, 'a.pdf', 'application/pdf'), 'not a valid PDF'],
    ['a PDF named .txt', text(new Uint8Array([...PDF, 0xff, 0x00])), 'not valid UTF-8'],
    ['a PNG named .json', file(PNG, 'a.json'), 'not valid UTF-8'],
    ['an image over 10 MiB', sized(PNG, 10 * MiB + 1, 'a.png'), 'Attachment 1 is over 10 MiB'],
    ['a PDF over 10 MiB', sized(PDF, 10 * MiB + 1, 'a.pdf'), 'Attachment 1 is over 10 MiB'],
    ['text over 2 MiB', text('x'.repeat(2 * MiB + 1)), 'Attachment 1 is over 2 MiB'],
    ['Markdown over 2 MiB', file('x'.repeat(2 * MiB + 1), 'a.md'), 'is over 2 MiB'],
    ['CSV over 2 MiB', file('x'.repeat(2 * MiB + 1), 'a.csv'), 'is over 2 MiB'],
    ['JSON over 2 MiB', file('x'.repeat(2 * MiB + 1), 'a.json'), 'is over 2 MiB'],
    ['text that is not UTF-8', text(new Uint8Array([0x6c, 0x6f, 0x67, 0xff])), 'not valid UTF-8'],
    ['text cut mid-character', text(new Uint8Array([0xe2, 0x9c])), 'not valid UTF-8'],
    ['text with a NUL byte', text('a\u0000b'), 'contains U+0000 on line 1'],
    // An OSC 8 hyperlink, then a screen clear: terminal escapes start with ESC.
    ['a terminal escape', text('ok\n\u001b]8;;https://x.example\u001b\\hi'), 'U+001B on line 2'],
    ['an escape in Markdown', file('# ok\n\u001b[2J', 'a.md'), 'U+001B on line 2'],
    ['an escape in CSV', file('a,b\n\u001b[2J,1', 'a.csv'), 'U+001B on line 2'],
    ['an escape in JSON', file('{"a":"\u001b[2J"}', 'a.json'), 'U+001B on line 1'],
    ['DEL', text('a\u007f'), 'contains U+007F'],
    // C1 controls: xterm.js reads U+009B as CSI and U+009D as OSC, like ESC [ and ESC ].
    ['a C1 CSI', text('ok\n\u009b2J'), 'U+009B on line 2'],
    ['a C1 OSC', text('\u009d8;;https://x.example\u009chi'), 'contains U+009D'],
    ['a C1 next line', text('a\u0085b'), 'contains U+0085'],
    ['a form feed', text('a\fb'), 'contains U+000C'],
    ['a right-to-left override', text('a\n\nfile\u202Etxt.exe'), 'U+202E on line 3'],
    ['a bidi isolate', text('\u2066x\u2069'), 'contains U+2066'],
  ])('refuses %s', async (_name, input, message) => {
    expect(await validateAttachments([input])).toContain(message);
  });

  it('accepts text just past the C1 controls', async () => {
    expect(await validateAttachments([text('caf\u00e9\u00a0\u00ff \u2713')])).toHaveLength(1);
  });

  it.each(['a.txt', 'a.log', 'a.md', 'a.csv', 'a.json'])(
    'accepts %s of exactly 2 MiB',
    async (name) => {
      expect(await validateAttachments([file('x'.repeat(2 * MiB), name)])).toHaveLength(1);
    },
  );

  it.each([
    [PNG, 'a.png'],
    [PDF, 'a.pdf'],
  ])('accepts a file of exactly 10 MiB named %#', async (head, name) => {
    expect(await validateAttachments([sized(head, 10 * MiB, name)])).toHaveLength(1);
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
