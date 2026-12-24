import { afterEach, expect, it, vi } from 'vitest';
import { setAttachmentStorage } from './storage.js';
import { withImages } from './upload.js';

afterEach(() => setAttachmentStorage(null));

const png = { mimeType: 'image/png', contentBase64: 'iVBORw0KGgo=' };

it('rejects a mismatched signature before writing any files', async () => {
  const put = vi.fn();
  setAttachmentStorage({ kind: 'filesystem', put, get: vi.fn(), delete: vi.fn() });
  await expect(
    withImages('ws', [png, { ...png, mimeType: 'image/jpeg' }], vi.fn()),
  ).rejects.toThrow('not a valid');
  expect(put).not.toHaveBeenCalled();
});

it('removes stored images when the database write fails', async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  const put = vi.fn();
  setAttachmentStorage({ kind: 'filesystem', put, get: vi.fn(), delete: remove });
  await expect(
    withImages('ws', [png], async ([row]) => {
      expect(row).toMatchObject({ workspaceId: 'ws', byteSize: 8, filename: 'attachment-1.png' });
      throw new Error('conflict');
    }),
  ).rejects.toThrow('conflict');
  expect(remove).toHaveBeenCalledWith([put.mock.calls[0][0]]);
});
