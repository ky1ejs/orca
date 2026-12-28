import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAttachmentHandler, handleAttachmentLink } from './route.js';
import { createS3Storage, setAttachmentStorage, type AttachmentStorage } from './storage.js';
import { prepare, signedUrl, stageKey, staged } from './signed.js';
import type { ServerContext } from '../context.js';
import { signJwt } from '../auth/jwt.js';

const ATTACHMENT = {
  id: 'att1',
  taskId: 'task1',
  workspaceId: 'ws1',
  filename: 'screenshot-1.png',
  mimeType: 'image/png',
  byteSize: 4,
  storageKey: 'tasks/ws1/task1/att1',
  createdAt: new Date(),
};

function mockPrisma(attachment: typeof ATTACHMENT = ATTACHMENT) {
  return {
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user1' }) },
    taskAttachment: { findUnique: vi.fn().mockResolvedValue(attachment) },
    task: { findUnique: vi.fn().mockResolvedValue({ id: 'task1', workspaceId: 'ws1' }) },
    workspace: { findUnique: vi.fn().mockResolvedValue({ deletedAt: null }) },
    workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) },
  };
}

function storageWith(get: AttachmentStorage['get']): AttachmentStorage {
  return { kind: 'filesystem', put: vi.fn(), delete: vi.fn(), get };
}

let token: string;

beforeAll(async () => {
  process.env.JWT_SECRET ??= 'route-test-secret';
  token = await signJwt({ sub: 'user1', email: 'user1@orca.local' });
});

afterEach(() => setAttachmentStorage(null));

async function download(prisma = mockPrisma()) {
  const handler = createAttachmentHandler(prisma as never);
  return handler(
    new Request('http://orca.test/attachments/att1', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    '/attachments/att1',
  );
}

describe('GET /attachments/:id', () => {
  it('serves the file uncached, with CORS and nosniff', async () => {
    setAttachmentStorage(storageWith(async () => new Uint8Array([1, 2, 3, 4])));
    const res = await download();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-expose-headers')).toBe('Content-Disposition');
  });

  it('answers a storage failure with 502 and the CORS headers', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    setAttachmentStorage(
      storageWith(() =>
        Promise.reject(Object.assign(new Error('denied'), { code: 'AccessDenied' })),
      ),
    );
    const res = await download();
    expect(res.status).toBe(502);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    error.mockRestore();
  });

  it('refuses an oversized record without reading it', async () => {
    const get = vi.fn();
    setAttachmentStorage(storageWith(get));
    const res = await download(mockPrisma({ ...ATTACHMENT, byteSize: 50 * 1024 * 1024 }));
    expect(res.status).toBe(413);
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['image/png', 'a.png'],
    ['image/jpeg', 'a.jpg'],
    ['image/gif', 'a.gif'],
    ['image/webp', 'a.webp'],
  ])('shows a %s image inline with its exact type and no sandbox', async (mimeType, filename) => {
    setAttachmentStorage(storageWith(async () => new Uint8Array([1])));
    const res = await download(mockPrisma({ ...ATTACHMENT, filename, mimeType }));
    expect(res.headers.get('content-type')).toBe(mimeType);
    expect(res.headers.get('content-disposition')).toBe(`inline; filename="${filename}"`);
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it.each([
    ['text/plain', 'logs.txt', 'text/plain; charset=utf-8'],
    ['text/markdown', 'notes.md', 'text/markdown; charset=utf-8'],
    ['text/csv', 'rows.csv', 'text/csv; charset=utf-8'],
    ['application/json', 'state.json', 'application/json; charset=utf-8'],
    ['application/pdf', 'report.pdf', 'application/pdf'],
    // A type Orca doesn't accept, such as a row from before these rules.
    ['text/html', 'page.html', 'application/octet-stream'],
    ['image/svg+xml', 'logo.svg', 'application/octet-stream'],
  ])(
    'downloads a %s file as %s, sandboxed and never inline',
    async (mimeType, filename, contentType) => {
      setAttachmentStorage(storageWith(async () => new TextEncoder().encode('log ✓\n')));
      const res = await download(mockPrisma({ ...ATTACHMENT, filename, mimeType }));
      expect(res.headers.get('content-type')).toBe(contentType);
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${filename}"`);
      expect(res.headers.get('content-security-policy')).toBe('sandbox');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await res.text()).toBe('log ✓\n');
    },
  );

  it("keeps an uploader's filename to safe characters in the header", async () => {
    setAttachmentStorage(storageWith(async () => new Uint8Array([1])));
    const res = await download(
      mockPrisma({ ...ATTACHMENT, filename: 'my "notes"\r\n.md', mimeType: 'text/markdown' }),
    );
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="my__notes___.md"');
  });

  it('gives a signed download the same headers, for a project file', async () => {
    const { signedUrl } = await import('./signed.js');
    const project = { ...ATTACHMENT, filename: 'spec.pdf', mimeType: 'application/pdf' };
    const prisma = {
      ...mockPrisma(),
      messageImage: { findUnique: vi.fn().mockResolvedValue(null) },
      projectAttachment: { findUnique: vi.fn().mockResolvedValue(project) },
    };
    prisma.taskAttachment.findUnique.mockResolvedValue(null);
    setAttachmentStorage(storageWith(async () => new TextEncoder().encode('%PDF-1.4')));
    const url = await signedUrl('GET', 'att1', 'user1');
    const res = await createAttachmentHandler(prisma as never)(
      new Request(url),
      '/attachments/att1',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="spec.pdf"');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

it('limits comment and answer images to workspace members', async () => {
  const prisma = {
    ...mockPrisma(),
    messageImage: { findUnique: vi.fn().mockResolvedValue(ATTACHMENT) },
  };
  prisma.taskAttachment.findUnique.mockResolvedValue(null);
  setAttachmentStorage(storageWith(async () => new Uint8Array([1])));
  expect((await download(prisma)).status).toBe(200);
  prisma.workspaceMembership.findUnique.mockResolvedValue(null);
  expect((await download(prisma)).status).toBe(404);
});

it('requires a bearer session and task access when downloading a linked task attachment', async () => {
  const prisma = mockPrisma();
  const read = vi.fn();
  setAttachmentStorage(storageWith(read));
  const path = '/attachments/att1';
  expect(
    (await createAttachmentHandler(prisma as never)(new Request(`http://orca.test${path}`), path))
      .status,
  ).toBe(401);
  prisma.workspaceMembership.findUnique.mockResolvedValue(null);
  expect((await download(prisma)).status).toBe(404);
  expect(read).not.toHaveBeenCalled();
});

it('redirects desktop attachment links to the configured web origin with only the ID', () => {
  vi.stubEnv('ORCA_APP_URL', 'https://app.example/setup');
  try {
    const path = '/_attachments/att1';
    const response = handleAttachmentLink(
      new Request(`https://orca.test${path}?unused=value`),
      path,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://app.example/_attachments/att1');
    expect(
      handleAttachmentLink(new Request('https://orca.test'), '/_attachments/%2f%2fexternal.test')
        .status,
    ).toBe(404);
  } finally {
    vi.unstubAllEnvs();
  }
});

describe('PUT /attachments/:id', () => {
  const actor = 'user1';
  const bytes = new TextEncoder().encode('upload me');
  const mimeType = 'text/plain';
  const input = {
    targetType: 'TASK',
    targetId: 'task1',
    filename: 'note.txt',
    byteSize: bytes.length,
  };

  function put(url: string, body = bytes, type = mimeType, size = bytes.length) {
    return new Request(url, {
      method: 'PUT',
      headers: { 'Content-Type': type, 'Content-Length': String(size) },
      body,
    });
  }

  it('prepares an API URL with S3 and finalizes the bytes sent to it', async () => {
    vi.stubEnv('PUBLIC_URL', 'https://orca.test/');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const objects = new Map<string, Blob>();
      const presign = vi.fn(() => 'https://bucket.invalid/staged');
      setAttachmentStorage(
        createS3Storage({
          presign,
          write: vi.fn(async (key, data) => {
            objects.set(key, data);
          }),
          file: vi.fn(),
          delete: vi.fn(),
        }),
      );
      const upload = { ...input, mimeType, attachmentId: null };
      const create = vi.fn();
      const update = vi.fn();
      const prisma = {
        $transaction: vi.fn(),
        attachmentUpload: {
          create,
          update,
          findUnique: vi.fn().mockResolvedValue(upload),
          findMany: vi.fn(),
        },
        attachmentGarbage: { create: vi.fn(), delete: vi.fn() },
        workspaceMembership: { findUniqueOrThrow: vi.fn() },
      };
      const context = { userId: actor, prisma } as unknown as ServerContext;
      const ticket = await prepare(context, input, 'ws1');
      expect(new URL(ticket.uploadUrl).origin).toBe('https://orca.test');
      expect(presign).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledWith({
        data: {
          ...input,
          id: ticket.uploadId,
          userId: actor,
          workspaceId: 'ws1',
          mimeType,
          expiresAt: ticket.expiresAt,
        },
      });

      const response = await createAttachmentHandler(context.prisma)(
        put(ticket.uploadUrl),
        '/attachments/' + ticket.uploadId,
      );
      expect(response.status).toBe(200);
      const stage = stageKey(ticket.uploadId);
      const object = objects.get(stage)!;
      expect(new Uint8Array(await object.arrayBuffer())).toEqual(bytes);

      prisma.attachmentUpload.findMany.mockResolvedValue([{ ...upload, id: ticket.uploadId }]);
      fetchSpy.mockResolvedValueOnce(
        new Response(object, {
          headers: { 'Content-Type': mimeType, 'Content-Length': String(bytes.length) },
        }),
      );
      const [saved] = await staged(
        context,
        'ws1',
        'TASK',
        input.targetId,
        [ticket.uploadId],
        async (rows, consume) => {
          await consume(context.prisma);
          return rows;
        },
      );
      expect(presign).toHaveBeenCalledWith(stage, { method: 'GET', expiresIn: 60 });
      expect(new Uint8Array(await objects.get(saved.storageKey)!.arrayBuffer())).toEqual(bytes);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { attachmentId: saved.id } }),
      );
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ['bad signature', 403, 'Invalid upload URL'],
    ['expired ticket', 403, 'Upload expired'],
    ['wrong type', 400, 'Incorrect headers'],
    ['wrong length', 400, 'Incorrect headers'],
    ['wrong body size', 400, 'Incorrect size'],
    ['failed save', 502, 'Attachment storage error'],
  ])('rejects a %s with CORS and a safe response', async (reason, status, message) => {
    const id = 'upload1';
    const url = await signedUrl('PUT', id, actor);
    const findUnique = vi
      .fn()
      .mockResolvedValue(reason === 'expired ticket' ? null : { ...input, mimeType });
    const write = vi.fn().mockRejectedValue(new Error('private https://bucket.invalid'));
    setAttachmentStorage(createS3Storage({ write, file: vi.fn(), delete: vi.fn() }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const request = put(
        reason === 'bad signature' ? url.replace(/signature=.*/, 'signature=invalid') : url,
        reason === 'wrong body size' ? bytes.slice(1) : bytes,
        reason === 'wrong type' ? 'image/png' : mimeType,
        reason === 'wrong length' ? bytes.length + 1 : bytes.length,
      );
      const res = await createAttachmentHandler({ attachmentUpload: { findUnique } } as never)(
        request,
        '/attachments/' + id,
      );
      expect(res.status).toBe(status);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.text()).toBe(message);
      expect(write).toHaveBeenCalledTimes(reason === 'failed save' ? 1 : 0);
      if (reason !== 'bad signature') {
        expect(findUnique).toHaveBeenCalledWith({
          where: { id, userId: actor, attachmentId: null, expiresAt: { gt: expect.any(Date) } },
        });
      }
    } finally {
      error.mockRestore();
    }
  });
});
