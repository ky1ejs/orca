import { safeStorage } from 'electron';
import { app } from 'electron';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// Encrypted with the OS key store (Keychain on macOS). Electron 45 deprecates
// safeStorage's synchronous methods and Electron 46 removes them; the
// asynchronous ones decrypt what the synchronous ones wrote.
const AUTH_FILE = () => join(app.getPath('userData'), 'auth');

export async function storeToken(token: string): Promise<void> {
  const encrypted = await safeStorage.encryptStringAsync(token);
  writeFileSync(AUTH_FILE(), encrypted);
}

export async function readToken(): Promise<string | null> {
  try {
    const encrypted = readFileSync(AUTH_FILE());
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(encrypted);
    // The key changed since the token was saved: save it again under the
    // current key.
    if (shouldReEncrypt) await storeToken(result);
    return result;
  } catch {
    return null;
  }
}

export function clearToken(): void {
  try {
    unlinkSync(AUTH_FILE());
  } catch {
    // File may not exist
  }
}
