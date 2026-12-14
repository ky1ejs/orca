import { app, dialog, type BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Larger than any attachment Orca stores (images go up to 10 MB). */
const MAX_SAVE_BYTES = 16 * 1024 * 1024;

/**
 * Saves bytes the renderer downloaded to a file the user picks in a save
 * dialog, starting in Downloads. Used for attachments such as an app's log,
 * which come from outside the team: the file is written and never opened.
 * The packaged app loads its page from file://, where Chromium doesn't honour
 * a link's `download` attribute and `will-navigate` cancels the navigation, so
 * the renderer can't save through a link there. Returns whether it saved.
 */
export async function saveFileWithDialog(
  window: BrowserWindow | null,
  suggestedName: unknown,
  data: unknown,
): Promise<boolean> {
  if (typeof suggestedName !== 'string' || !(data instanceof Uint8Array)) {
    throw new Error('saveFile takes a file name and its bytes');
  }
  if (data.byteLength > MAX_SAVE_BYTES) throw new Error('The file is too large to save');
  const name = basename(suggestedName).replace(/[^\w.-]/g, '_') || 'download';
  const options = { defaultPath: join(app.getPath('downloads'), name) };
  const { canceled, filePath } = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return false;
  await writeFile(filePath, data);
  return true;
}
