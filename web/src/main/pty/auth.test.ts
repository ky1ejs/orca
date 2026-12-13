import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let userData = '';
// A stand-in for the OS key store: "encrypts" by prefixing the key's name, so
// a test can tell which key wrote the file.
let currentKey = 'key-1';
const encryptStringAsync = vi.fn(async (text: string) => Buffer.from(`${currentKey}:${text}`));
const decryptStringAsync = vi.fn(async (encrypted: Buffer) => {
  const [key, ...rest] = encrypted.toString().split(':');
  if (!key.startsWith('key-')) throw new Error('Error while decrypting the ciphertext');
  return { result: rest.join(':'), shouldReEncrypt: key !== currentKey };
});

vi.mock('electron', () => ({
  app: { getPath: () => userData },
  safeStorage: { encryptStringAsync, decryptStringAsync },
}));

const { storeToken, readToken, clearToken } = await import('./auth.js');

describe('auth token storage', () => {
  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'orca-auth-test-'));
    currentKey = 'key-1';
  });

  afterEach(() => {
    rmSync(userData, { recursive: true, force: true });
  });

  it('stores the token encrypted and reads it back', async () => {
    await storeToken('jwt-token');

    expect(readFileSync(join(userData, 'auth'), 'utf8')).toBe('key-1:jwt-token');
    await expect(readToken()).resolves.toBe('jwt-token');
  });

  it('returns null when no token is stored', async () => {
    await expect(readToken()).resolves.toBeNull();
  });

  it('returns null when the stored token cannot be decrypted', async () => {
    writeFileSync(join(userData, 'auth'), 'not encrypted');

    await expect(readToken()).resolves.toBeNull();
  });

  it('saves the token again under the current key when the key changed', async () => {
    await storeToken('jwt-token');
    currentKey = 'key-2';

    await expect(readToken()).resolves.toBe('jwt-token');
    expect(readFileSync(join(userData, 'auth'), 'utf8')).toBe('key-2:jwt-token');
  });

  it('rejects when encryption fails, leaving no file', async () => {
    encryptStringAsync.mockRejectedValueOnce(new Error('Encryption is not available.'));

    await expect(storeToken('jwt-token')).rejects.toThrow('Encryption is not available.');
    expect(existsSync(join(userData, 'auth'))).toBe(false);
  });

  it('clears the stored token, and does nothing when there is none', async () => {
    await storeToken('jwt-token');

    clearToken();
    expect(existsSync(join(userData, 'auth'))).toBe(false);
    expect(() => clearToken()).not.toThrow();
  });
});
