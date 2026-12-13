import { safeStorage } from 'electron';
import { app } from 'electron';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../logger.js';

// Encrypted with the OS key store (Keychain on macOS). Electron 45 deprecates
// safeStorage's synchronous methods and Electron 46 removes them; the
// asynchronous ones decrypt what the synchronous ones wrote.
const AUTH_FILE = () => join(app.getPath('userData'), 'auth');

// The async encrypt and decrypt let a read, a store and a clear interleave.
// Running every operation on the auth file in turn means a read that saves the
// token again can't bring back a cleared token or overwrite a newer one.
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation);
  queue = result.catch(() => undefined);
  return result;
}

async function writeToken(token: string): Promise<void> {
  const encrypted = await safeStorage.encryptStringAsync(token);
  writeFileSync(AUTH_FILE(), encrypted);
}

export function storeToken(token: string): Promise<void> {
  return inTurn(() => writeToken(token));
}

export function readToken(): Promise<string | null> {
  return inTurn(async () => {
    let decrypted: { result: string; shouldReEncrypt: boolean };
    try {
      decrypted = await safeStorage.decryptStringAsync(readFileSync(AUTH_FILE()));
    } catch {
      return null;
    }
    // The key changed since the token was saved: save it again under the
    // current key. The token is still good if that fails, so keep it.
    if (decrypted.shouldReEncrypt) {
      try {
        await writeToken(decrypted.result);
      } catch (err) {
        logger.error('Failed to save the auth token again under the current key', err);
      }
    }
    return decrypted.result;
  });
}

export function clearToken(): Promise<void> {
  return inTurn(async () => {
    try {
      unlinkSync(AUTH_FILE());
    } catch {
      // File may not exist
    }
  });
}
