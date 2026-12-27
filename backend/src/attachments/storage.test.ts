import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  attachmentStorageFromEnv,
  attachmentStorageKey,
  createFilesystemStorage,
  createS3Storage,
} from './storage.js';

const directories: string[] = [];

async function tempStorage() {
  const directory = await mkdtemp(join(tmpdir(), 'orca-attachments-'));
  directories.push(directory);
  return createFilesystemStorage(directory);
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('filesystem attachment storage', () => {
  it('stores, reads and deletes bytes', async () => {
    const storage = await tempStorage();
    const key = attachmentStorageKey('ws1', 'att1');
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    await storage.put(key, new Blob([bytes]), 'image/png');
    expect(await storage.get(key)).toEqual(bytes);

    await storage.delete([key]);
    expect(await storage.get(key)).toBeNull();
  });

  it('returns null for a missing key and ignores deleting one', async () => {
    const storage = await tempStorage();
    expect(await storage.get('tasks/none')).toBeNull();
    await expect(storage.delete(['tasks/none'])).resolves.toBeUndefined();
  });

  it('refuses a key that leaves its folder', async () => {
    const storage = await tempStorage();
    await expect(storage.get('../outside')).rejects.toThrow('Invalid attachment key');
    await expect(storage.put('/etc/passwd', new Blob([]), 'image/png')).rejects.toThrow(
      'Invalid attachment key',
    );
  });
});

describe('attachmentStorageFromEnv', () => {
  it('is null when nothing is configured', () => {
    expect(attachmentStorageFromEnv({})).toBeNull();
  });

  it('uses a folder when ATTACHMENT_STORAGE_DIR is set', () => {
    expect(attachmentStorageFromEnv({ ATTACHMENT_STORAGE_DIR: tmpdir() })?.kind).toBe('filesystem');
  });

  it('disables storage, naming the missing variables, when BUCKET_NAME is set without them', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(attachmentStorageFromEnv({ BUCKET_NAME: 'b', AWS_ACCESS_KEY_ID: 'id' })).toBeNull();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('AWS_ENDPOINT_URL_S3, AWS_SECRET_ACCESS_KEY is missing'),
    );
    error.mockRestore();
  });
});

describe('S3 attachment storage', () => {
  function stubClient(arrayBuffer: () => Promise<ArrayBuffer>) {
    return {
      write: vi.fn().mockResolvedValue(undefined),
      file: vi.fn(() => ({ arrayBuffer })),
      delete: vi.fn().mockResolvedValue(undefined),
    };
  }

  it('reads an object in one request', async () => {
    const client = stubClient(async () => new Uint8Array([7, 8]).buffer);
    expect(await createS3Storage(client).get('k')).toEqual(new Uint8Array([7, 8]));
    expect(client.file).toHaveBeenCalledTimes(1);
  });

  it('returns null for a missing object', async () => {
    const missing = Object.assign(new Error('missing'), { name: 'S3Error', code: 'NoSuchKey' });
    const client = stubClient(() => Promise.reject(missing));
    expect(await createS3Storage(client).get('k')).toBeNull();
  });

  it('rethrows other storage errors', async () => {
    const denied = Object.assign(new Error('denied'), { name: 'S3Error', code: 'AccessDenied' });
    const client = stubClient(() => Promise.reject(denied));
    await expect(createS3Storage(client).get('k')).rejects.toThrow('denied');
  });

  it('writes with the content type and deletes each key', async () => {
    const client = stubClient(async () => new ArrayBuffer(0));
    const storage = createS3Storage(client);
    const blob = new Blob([new Uint8Array([1])]);
    await storage.put('k', blob, 'image/png');
    await storage.delete(['a', 'b']);
    expect(client.write).toHaveBeenCalledWith('k', blob, { type: 'image/png' });
    expect(client.delete).toHaveBeenCalledTimes(2);
  });
});

it('rejects mismatched staging object headers before buffering', async () => {
  const presign = vi.fn(() => 'https://bucket.invalid/pending/id');
  const adapter = createS3Storage({ presign, write: vi.fn(), file: vi.fn(), delete: vi.fn() });
  const request = vi.spyOn(globalThis, 'fetch');
  try {
    for (const [type, length] of [
      ['image/jpeg', '2'],
      ['image/png', '300000000'],
      ['image/png', '2'],
    ]) {
      request.mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2]), {
          headers: { 'content-type': type, 'content-length': length },
        }),
      );
      const data = await adapter.readPending?.('pending/id', 2, 'image/png');
      expect(data).toEqual(type === 'image/png' && length === '2' ? new Uint8Array([1, 2]) : null);
    }
  } finally {
    request.mockRestore();
  }
});

it('round-trips every accepted attachment type through the real Bun S3 client', async () => {
  // Vitest runs on Node. Exercise Bun's client over HTTP so the headers here
  // are the ones the storage service actually receives.
  await promisify(execFile)('bun', [
    '--eval',
    `
      import assert from 'node:assert/strict';
      import { createS3Storage } from './src/attachments/storage.ts';
      import accepted from './src/attachments/attachment-types.json';

      const objects = new Map();
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (request.method === 'PUT') {
            objects.set(path, {
              data: await request.arrayBuffer(),
              type: request.headers.get('content-type'),
            });
            return new Response();
          }
          const object = objects.get(path);
          if (request.method !== 'GET' || !object) return new Response(null, { status: 404 });
          return new Response(object.data, {
            headers: {
              'Content-Type': object.type,
              'Content-Length': String(object.data.byteLength),
            },
          });
        },
      });

      try {
        const storage = createS3Storage(new Bun.S3Client({
          endpoint: server.url.origin,
          bucket: 'test-bucket',
          accessKeyId: 'test',
          secretAccessKey: 'test',
          region: 'us-east-1',
        }));
        const bytes = new Uint8Array([1, 2, 3]);
        for (const { mimeType, extensions } of accepted.types) {
          for (const extension of extensions) {
            const key = 'pending/sample.' + extension;
            await storage.put(key, new Blob([bytes]), mimeType);
            assert.deepEqual(await storage.readPending(key, bytes.length, mimeType), bytes, extension);
          }
        }
        assert.equal(await storage.readPending('pending/sample.txt', bytes.length, 'application/pdf'), null);
      } finally {
        server.stop(true);
      }
    `,
  ]);
});
