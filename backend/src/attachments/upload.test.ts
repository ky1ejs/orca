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

it('checks the decoded 30 MiB boundary before writing any files', async () => {
  const put = vi.fn();
  setAttachmentStorage({ kind: 'filesystem', put, get: vi.fn(), delete: vi.fn() });
  function batch(extra: number) {
    const bytes = Buffer.alloc((30 * 1024 * 1024) / 4 + extra);
    Buffer.from(png.contentBase64, 'base64').copy(bytes);
    return Array(4).fill({ ...png, contentBase64: bytes.toString('base64') });
  }
  await expect(withImages('ws', batch(3), vi.fn())).rejects.toThrow('30 MB combined');
  expect(put).not.toHaveBeenCalled();
  await withImages('ws', batch(0), vi.fn());
  expect(put).toHaveBeenCalledTimes(4);
});

it('takes images only: a text file and a sixth image are refused before writing', async () => {
  const put = vi.fn();
  setAttachmentStorage({ kind: 'filesystem', put, get: vi.fn(), delete: vi.fn() });
  const text = {
    mimeType: 'text/plain',
    contentBase64: Buffer.from('log line\n').toString('base64'),
  };
  await expect(withImages('ws', [text], vi.fn())).rejects.toThrow(
    'must be image/png or image/jpeg',
  );
  await expect(withImages('ws', Array(6).fill(png), vi.fn())).rejects.toThrow(
    'Select up to five images',
  );
  expect(put).not.toHaveBeenCalled();
});
