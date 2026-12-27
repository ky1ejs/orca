import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAttachmentStorage } from './storage.js';
import { prepare, reference, staged, signedUrl, verifyUrl, sweepUploads } from './signed.js';
import type { ServerContext } from '../context.js';

const MiB = 1024 * 1024;
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

afterEach(() => {
  setAttachmentStorage(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
it('binds signed URLs to the method, object and deadline', async () => {
  vi.stubEnv('JWT_SECRET', 'unit-test');
  vi.useFakeTimers();
  const url = await signedUrl('PUT', 'id', 'user');
  const put = new Request(url, { method: 'PUT' });
  expect(await verifyUrl(put, 'id')).toBe('user');
  expect(await verifyUrl(put, 'other')).toBeNull();
  expect(await verifyUrl(new Request(url), 'id')).toBeNull();
  vi.advanceTimersByTime(601000);
  expect(await verifyUrl(put, 'id')).toBeNull();
});
it.each(['GET', 'PUT'] as const)(
  'uses the public origin for %s when the agent origin is unset',
  async (method) => {
    vi.stubEnv('JWT_SECRET', 'unit-test');
    vi.stubEnv('PUBLIC_URL', 'https://api.example.test');
    vi.stubEnv('ATTACHMENT_LINK_ORIGIN', undefined);
    expect(await signedUrl(method, 'id', 'user', true)).toContain(reference('id') + '?signature=');
  },
);
it('rejects mismatched signatures and size, duplicates, counts and excessive totals', async () => {
  const put = vi.fn();
  setAttachmentStorage({
    kind: 'filesystem',
    put,
    get: vi.fn().mockResolvedValue(new Uint8Array(8)),
    delete: vi.fn(),
  });
  const findMany = vi.fn();
  const c = { prisma: { attachmentUpload: { findMany } } } as unknown as ServerContext;
  const submit = (ids: string[]) => staged(c, 'ws', 'PROJECT', 'p', ids, vi.fn());
  const row = (id: string, filename: string, mimeType: string, byteSize = 8) => ({
    id,
    filename,
    mimeType,
    byteSize,
  });
  await expect(submit(['a', 'a'])).rejects.toThrow('unique');
  await expect(submit(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])).rejects.toThrow(
    'Select up to 8 unique uploads',
  );
  findMany.mockResolvedValueOnce([row('a', 'a.png', 'image/png')]);
  await expect(submit(['a'])).rejects.toThrow('not a valid PNG');
  findMany.mockResolvedValueOnce([row('a', 'a.png', 'image/png', 9)]);
  await expect(submit(['a'])).rejects.toThrow('size');
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];
  findMany.mockResolvedValueOnce(six.map((id) => row(id, id + '.png', 'image/png')));
  await expect(submit(six)).rejects.toThrow('At most 5 images');
  const four = ['a', 'b', 'c', 'd'];
  findMany.mockResolvedValueOnce(four.map((id) => row(id, id + '.pdf', 'application/pdf')));
  await expect(submit(four)).rejects.toThrow("At most 3 files that aren't images");
  findMany.mockResolvedValueOnce([
    ...six.slice(0, 3).map((id) => row(id, id + '.png', 'image/png', 10 * MiB)),
    row('d', 'd.pdf', 'application/pdf', 1),
  ]);
  await expect(submit(four)).rejects.toThrow('Attachments may add up to 30 MiB');
  expect(put).not.toHaveBeenCalled();
});
it('retries failed stages and final keys without starving the rest of the queue', async () => {
  const remove = vi
    .fn()
    .mockRejectedValueOnce(new Error('storage failure'))
    .mockRejectedValueOnce(new Error('storage failure'))
    .mockResolvedValue(undefined);
  setAttachmentStorage({ kind: 'filesystem', put: vi.fn(), get: vi.fn(), delete: remove });
  const uploads = { deleteMany: vi.fn() };
  const garbage = {
    findMany: vi
      .fn()
      .mockResolvedValue(
        ['pending/u', 'final', 'pending/v', 'other'].map((storageKey) => ({ storageKey })),
      ),
    deleteMany: vi.fn(),
    updateMany: vi.fn(),
  };
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await sweepUploads({ attachmentUpload: uploads, attachmentGarbage: garbage } as never);
    expect(remove.mock.calls).toEqual([[['pending/u']], [['final']], [['pending/v']], [['other']]]);
    expect(garbage.deleteMany.mock.calls).toEqual([
      [{ where: { storageKey: 'pending/v' } }],
      [{ where: { storageKey: 'other' } }],
    ]);
    expect(garbage.updateMany.mock.calls.map(([args]) => args.where.storageKey)).toEqual([
      'pending/u',
      'final',
    ]);
    expect(uploads.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: expect.any(Date) } },
    });
  } finally {
    log.mockRestore();
  }
});

it('accepts exactly 30 MiB, the signed-upload total, and rejects one extra byte before reading', async () => {
  const ids = ['a', 'b', 'c'];
  const size = (30 * MiB) / ids.length;
  // Pad a one-pixel PNG with a private ancillary chunk just before IEND.
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const chunk = Buffer.alloc(size - pixel.length);
  chunk.writeUInt32BE(chunk.length - 12);
  chunk.write('paDd', 4);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const data = Buffer.concat([pixel.subarray(0, -12), chunk, pixel.subarray(-12)]);
  const put = vi.fn();
  const get = vi.fn().mockResolvedValue(data);
  setAttachmentStorage({ kind: 'filesystem', get, put, delete: vi.fn() });
  const batch = ids.map((id) => ({
    id,
    filename: id + '.png',
    mimeType: 'image/png',
    byteSize: size,
  }));
  const findMany = vi.fn().mockResolvedValue(batch);
  const prisma = { attachmentUpload: { findMany }, attachmentGarbage: { create: vi.fn() } };
  const context = { prisma } as unknown as ServerContext;
  const submit = () => staged(context, 'ws', 'TASK', 't', ids, async (rows) => rows.length);
  batch[0].byteSize++;
  await expect(submit()).rejects.toThrow('Attachments may add up to 30 MiB');
  expect(get).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  batch[0].byteSize--;
  await expect(submit()).resolves.toBe(3);
  expect(put).toHaveBeenCalledTimes(3);
});

describe('prepare', () => {
  const context = () => {
    const create = vi.fn();
    const prisma = {
      $transaction: vi.fn(),
      attachmentUpload: { create },
      attachmentGarbage: { create: vi.fn() },
    };
    return { create, context: { userId: 'user', prisma } as unknown as ServerContext };
  };
  const input = (filename: string, byteSize = 10) => ({
    targetType: 'TASK',
    targetId: 't',
    filename,
    byteSize,
  });

  it.each([
    ['shot.png', 'image/png'],
    ['shot.JPG', 'image/jpeg'],
    ['shot.jpeg', 'image/jpeg'],
    ['anim.gif', 'image/gif'],
    ['shot.webp', 'image/webp'],
    ['logs.txt', 'text/plain'],
    ['app.log', 'text/plain'],
    ['notes.md', 'text/markdown'],
    ['rows.csv', 'text/csv'],
    ['state.json', 'application/json'],
    ['report.pdf', 'application/pdf'],
  ])('stages %s as %s, the type its extension names', async (filename, mimeType) => {
    vi.stubEnv('JWT_SECRET', 'unit-test');
    setAttachmentStorage({ kind: 'filesystem', put: vi.fn(), get: vi.fn(), delete: vi.fn() });
    const { create, context: c } = context();
    const ticket = await prepare(c, input(filename), 'ws');
    expect(ticket.requiredHeaders).toEqual({ contentType: mimeType });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ filename, mimeType }) });
  });

  it.each([
    ['an SVG', input('a.svg'), "isn't a type Orca accepts"],
    ['a HEIC photo', input('a.heic'), "isn't a type Orca accepts"],
    ['HTML', input('a.html'), "isn't a type Orca accepts"],
    ['a name with no extension', input('logs'), "isn't a type Orca accepts"],
    ['a path', input('../a.png'), 'with no path'],
    ['an empty file', input('a.png', 0), '1 byte to 10 MiB'],
    ['an image over 10 MiB', input('a.png', 10 * MiB + 1), '1 byte to 10 MiB'],
    ['a PDF over 10 MiB', input('a.pdf', 10 * MiB + 1), '1 byte to 10 MiB'],
    ['Markdown over 2 MiB', input('a.md', 2 * MiB + 1), '1 byte to 2 MiB'],
    ['text over 2 MiB', input('a.log', 2 * MiB + 1), '1 byte to 2 MiB, the limit for text/plain'],
  ])('refuses %s', async (_name, args, message) => {
    setAttachmentStorage({ kind: 'filesystem', put: vi.fn(), get: vi.fn(), delete: vi.fn() });
    const { create, context: c } = context();
    await expect(prepare(c, args, 'ws')).rejects.toThrow(message);
    expect(create).not.toHaveBeenCalled();
  });

  it('takes each type up to its own limit', async () => {
    vi.stubEnv('JWT_SECRET', 'unit-test');
    setAttachmentStorage({ kind: 'filesystem', put: vi.fn(), get: vi.fn(), delete: vi.fn() });
    const { context: c } = context();
    await expect(prepare(c, input('a.pdf', 10 * MiB), 'ws')).resolves.toBeDefined();
    await expect(prepare(c, input('a.csv', 2 * MiB), 'ws')).resolves.toBeDefined();
  });
});

describe('claiming staged uploads', () => {
  const claim = async (filename: string, mimeType: string, data: Uint8Array) => {
    const put = vi.fn();
    setAttachmentStorage({
      kind: 'filesystem',
      put,
      get: vi.fn().mockResolvedValue(data),
      delete: vi.fn(),
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([{ id: 'a', filename, mimeType, byteSize: data.length }]);
    const prisma = { attachmentUpload: { findMany }, attachmentGarbage: { create: vi.fn() } };
    const context = { userId: 'user', prisma } as unknown as ServerContext;
    const result = await staged(context, 'ws', 'TASK_COMMENT', 't', ['a'], async (rows) => rows);
    return { put, result };
  };
  const bytes = (text: string) => new TextEncoder().encode(text);

  it.each([
    ['notes.md', 'text/markdown', bytes('# Notes\n')],
    ['rows.csv', 'text/csv', bytes('a,b\n')],
    ['state.json', 'application/json', bytes('{}')],
    ['app.log', 'text/plain', bytes('ok\n')],
    ['report.pdf', 'application/pdf', bytes('%PDF-1.4\n')],
    ['anim.gif', 'image/gif', bytes('GIF89a..')],
    ['shot.webp', 'image/webp', bytes('RIFF....WEBPVP8 ')],
  ])(
    'stores %s, checked by content, with its own name and type',
    async (filename, mimeType, data) => {
      const { put, result } = await claim(filename, mimeType, data);
      expect(result).toMatchObject([{ filename, mimeType, byteSize: data.length }]);
      expect(put).toHaveBeenCalledWith(
        expect.stringMatching(/^attachments\/ws\//),
        expect.any(File),
        mimeType,
      );
    },
  );

  it.each([
    [
      'an escape in Markdown',
      'notes.md',
      'text/markdown',
      bytes('ok\n\u001b[2J'),
      'U+001B on line 2',
    ],
    ['a bidi override in CSV', 'rows.csv', 'text/csv', bytes('a\u202Eb'), 'U+202E'],
    [
      'JSON that is not UTF-8',
      'a.json',
      'application/json',
      new Uint8Array([0x7b, 0xff]),
      'not valid UTF-8',
    ],
    ['a PNG named .pdf', 'a.pdf', 'application/pdf', PNG_BYTES, 'not a valid PDF'],
    ['a PDF named .png', 'a.png', 'image/png', bytes('%PDF-1.4'), 'not a valid PNG'],
    // A record whose type disagrees with its name, such as one staged before these rules.
    ['a record typed against its name', 'logs.txt', 'image/png', bytes('ok'), "isn't a type"],
    [
      'a record of a type no longer taken',
      'a.svg',
      'image/svg+xml',
      bytes('<svg/>'),
      "isn't a type",
    ],
  ])('refuses %s', async (_name, filename, mimeType, data, message) => {
    await expect(claim(filename, mimeType, data)).rejects.toThrow(message);
  });
});
