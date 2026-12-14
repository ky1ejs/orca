import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockShowSaveDialog = vi.fn();
const mockWriteFile = vi.fn();

vi.mock('electron', () => ({
  app: { getPath: (name: string) => `/Users/me/${name}` },
  dialog: { showSaveDialog: (...args: unknown[]) => mockShowSaveDialog(...args) },
}));
vi.mock('node:fs/promises', () => ({
  writeFile: (...args: unknown[]) => mockWriteFile(...args),
}));

import { saveFileWithDialog } from './save-file.js';

const BYTES = new TextEncoder().encode('launch ok\n');
const WINDOW = {} as never;

beforeEach(() => {
  mockShowSaveDialog.mockReset();
  mockWriteFile.mockReset();
});

describe('saveFileWithDialog', () => {
  it('writes the bytes where the user chose, starting in Downloads', async () => {
    mockShowSaveDialog.mockResolvedValue({ canceled: false, filePath: '/Users/me/Desktop/a.txt' });
    expect(await saveFileWithDialog(WINDOW, 'attachment-6.txt', BYTES)).toBe(true);
    expect(mockShowSaveDialog).toHaveBeenCalledWith(WINDOW, {
      defaultPath: '/Users/me/downloads/attachment-6.txt',
    });
    expect(mockWriteFile).toHaveBeenCalledWith('/Users/me/Desktop/a.txt', BYTES);
  });

  it('writes nothing when the user cancels', async () => {
    mockShowSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    expect(await saveFileWithDialog(null, 'attachment-6.txt', BYTES)).toBe(false);
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('keeps a suggested name inside Downloads', async () => {
    mockShowSaveDialog.mockResolvedValue({ canceled: true });
    await saveFileWithDialog(null, '../../.ssh/authorized keys', BYTES);
    expect(mockShowSaveDialog).toHaveBeenCalledWith({
      defaultPath: '/Users/me/downloads/authorized_keys',
    });
  });

  it.each([
    ['a name that is not a string', 1, BYTES],
    ['data that is not bytes', 'a.txt', 'text'],
    ['more than 16 MB', 'a.txt', new Uint8Array(16 * 1024 * 1024 + 1)],
  ])('refuses %s', async (_name, name, data) => {
    await expect(saveFileWithDialog(null, name, data)).rejects.toThrow();
    expect(mockShowSaveDialog).not.toHaveBeenCalled();
  });
});
