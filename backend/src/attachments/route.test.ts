import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAttachmentHandler } from './route.js';
import { setAttachmentStorage, type AttachmentStorage } from './storage.js';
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
