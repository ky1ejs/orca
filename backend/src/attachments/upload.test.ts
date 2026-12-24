import { afterEach, expect, it, vi } from 'vitest';
import { setAttachmentStorage } from './storage.js';
import { staged, signedUrl, verifyUrl, sweepUploads } from './signed.js';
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
it('sweeps expired stages and unclaimed final keys', async () => {
  const remove = vi.fn();
  setAttachmentStorage({ kind: 'filesystem', put: vi.fn(), get: vi.fn(), delete: remove });
  const uploads = { findMany: vi.fn().mockResolvedValue([{ id: 'u' }]), deleteMany: vi.fn() };
  const garbage = {
    findMany: vi.fn().mockResolvedValue([{ storageKey: 'final' }]),
    deleteMany: vi.fn(),
  };
  await sweepUploads({ attachmentUpload: uploads, attachmentGarbage: garbage } as never);
  expect(remove.mock.calls).toEqual([[['pending/u']], [['final']]]);
  expect(garbage.deleteMany).toHaveBeenCalled();
  expect(uploads.deleteMany).toHaveBeenCalled();
});
