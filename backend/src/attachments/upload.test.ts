import { crc32 } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { setAttachmentStorage } from './storage.js';
import { prepare, staged, signedUrl, verifyUrl, sweepUploads } from './signed.js';
import type { ServerContext } from '../context.js';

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
it('rejects mismatched signatures and size, duplicates and excessive totals', async () => {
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
  await expect(submit(['a', 'a'])).rejects.toThrow('unique');
  await expect(submit(['a', 'b', 'c', 'd', 'e', 'f'])).rejects.toThrow('five');
  findMany.mockResolvedValueOnce([{ id: 'a', byteSize: 8, mimeType: 'image/png' }]);
  await expect(submit(['a'])).rejects.toThrow('not a valid');
  findMany.mockResolvedValueOnce([{ id: 'a', byteSize: 9, mimeType: 'image/png' }]);
  await expect(submit(['a'])).rejects.toThrow('size');
  const ids = ['a', 'b', 'c', 'd'];
  findMany.mockResolvedValueOnce(ids.map((id) => ({ id, byteSize: 8000000 })));
  await expect(submit(ids)).rejects.toThrow('30 MB');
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

it('accepts exactly 30 MiB and rejects one extra byte before writing', async () => {
  const ids = ['a', 'b', 'c', 'd'];
  const size = (30 * 1024 * 1024) / ids.length;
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
  await expect(submit()).rejects.toThrow('30 MB');
  expect(get).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  batch[0].byteSize--;
  await expect(submit()).resolves.toBe(4);
  expect(put).toHaveBeenCalledTimes(4);
});

it('takes images only: a text file is refused at prepare and when staged', async () => {
  const put = vi.fn();
  const log = new TextEncoder().encode('log line\n');
  setAttachmentStorage({
    kind: 'filesystem',
    put,
    get: vi.fn().mockResolvedValue(log),
    delete: vi.fn(),
  });
  const create = vi.fn();
  const findMany = vi
    .fn()
    .mockResolvedValue([
      { id: 'a', filename: 'logs.txt', mimeType: 'text/plain', byteSize: log.length },
    ]);
  const context = {
    userId: 'user',
    prisma: { attachmentUpload: { findMany, create }, attachmentGarbage: { create } },
  } as unknown as ServerContext;
  const input = { targetType: 'TASK', targetId: 't', filename: 'logs.txt', byteSize: log.length };
  await expect(prepare(context, { ...input, mimeType: 'text/plain' }, 'ws')).rejects.toThrow(
    'Invalid image metadata',
  );
  // A row staged some other way still meets the image check.
  await expect(staged(context, 'ws', 'TASK', 't', ['a'], vi.fn())).rejects.toThrow(
    'must be image/png or image/jpeg',
  );
  expect(create).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});
