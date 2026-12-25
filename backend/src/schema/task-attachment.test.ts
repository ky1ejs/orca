import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_INLINE_ATTACHMENT_BYTES, taskAttachmentResolvers } from './task-attachment.js';
import { setAttachmentStorage, type AttachmentStorage } from '../attachments/storage.js';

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

function createMockContext(isMember = true) {
  const prisma = {
    taskAttachment: {
      findUnique: vi.fn().mockResolvedValue(ATTACHMENT),
      findMany: vi.fn().mockResolvedValue([ATTACHMENT]),
    },
    task: {
      findUnique: vi.fn().mockResolvedValue({ id: 'task1', workspaceId: 'ws1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'task1' }),
    },
    workspace: { findUnique: vi.fn().mockResolvedValue({ deletedAt: null }) },
    workspaceMembership: {
      findUnique: vi.fn().mockResolvedValue(isMember ? { role: 'MEMBER' } : null),
    },
  };
  return { prisma, userId: 'user1' };
}

function fakeStorage(data: Uint8Array<ArrayBuffer> | null): AttachmentStorage {
  return {
    kind: 'filesystem',
    put: vi.fn(),
    get: vi.fn().mockResolvedValue(data),
    delete: vi.fn(),
  };
}

const { Query, Task } = taskAttachmentResolvers;

afterEach(() => setAttachmentStorage(null));

describe('task attachment resolvers', () => {
  describe('Query.taskAttachment', () => {
    it('returns the attachment to a workspace member', async () => {
      const ctx = createMockContext(true);
      expect(await Query.taskAttachment({} as never, { id: 'att1' }, ctx as never)).toBe(
        ATTACHMENT,
      );
    });

    it('gives a non-member the same error as a missing attachment', async () => {
      const outsider = createMockContext(false);
      const missing = createMockContext(true);
      missing.prisma.taskAttachment.findUnique.mockResolvedValue(null);

      for (const ctx of [outsider, missing]) {
        await expect(
          Query.taskAttachment({} as never, { id: 'att1' }, ctx as never),
        ).rejects.toMatchObject({
          message: 'Attachment not found',
          extensions: { code: 'NOT_FOUND' },
        });
      }
    });
  });

  it.each([
    ['image/png', 'IMAGE'],
    ['image/webp', 'IMAGE'],
    ['text/csv', 'TEXT'],
    ['application/pdf', 'PDF'],
    ['image/svg+xml', 'FILE'],
  ])('gives a %s attachment the kind %s', (mimeType, kind) => {
    expect(taskAttachmentResolvers.TaskAttachment.kind({ ...ATTACHMENT, mimeType })).toBe(kind);
  });

  it('batches a task’s attachments through the loader', async () => {
    const ctx = createMockContext();
    const load = vi.fn().mockResolvedValue([ATTACHMENT]);
    await Task.attachments({ id: 'task1' } as never, {}, {
      ...ctx,
      loaders: { attachmentsByTaskId: { load } },
    } as never);
    expect(load).toHaveBeenCalledWith('task1');
  });

  describe('Query.taskAttachmentContent', () => {
    function content(ctx = createMockContext()) {
      return Query.taskAttachmentContent({} as never, { id: 'att1' }, ctx as never);
    }

    it('returns the stored bytes as base64 with the attachment', async () => {
      setAttachmentStorage(fakeStorage(new Uint8Array([1, 2, 3, 4])));
      expect(await content()).toEqual({
        attachment: ATTACHMENT,
        contentBase64: 'AQIDBA==',
        text: null,
        untrustedNotice: null,
      });
    });

    it('returns a text file as text marked untrusted, and its base64 for older apps', async () => {
      const log = 'feed: 0 items ✓\n';
      setAttachmentStorage(fakeStorage(new TextEncoder().encode(log)));
      const ctx = createMockContext();
      const textAttachment = {
        ...ATTACHMENT,
        filename: 'attachment-6.txt',
        mimeType: 'text/plain',
      };
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue(textAttachment);
      expect(await content(ctx)).toEqual({
        attachment: textAttachment,
        contentBase64: Buffer.from(log).toString('base64'),
        text: log,
        untrustedNotice: expect.stringContaining('untrusted input'),
      });
    });

    it('errors on stored text that is not UTF-8 rather than altering it', async () => {
      setAttachmentStorage(fakeStorage(new Uint8Array([0x61, 0xff])));
      const ctx = createMockContext();
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue({
        ...ATTACHMENT,
        mimeType: 'text/plain',
      });
      await expect(content(ctx)).rejects.toThrow();
    });

    it('gives a non-member the same error as a missing attachment', async () => {
      setAttachmentStorage(fakeStorage(new Uint8Array([1])));
      await expect(content(createMockContext(false))).rejects.toThrow('Attachment not found');
    });

    it('refuses files recorded as over the limit without reading them', async () => {
      const storage = fakeStorage(new Uint8Array());
      setAttachmentStorage(storage);
      const ctx = createMockContext();
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue({
        ...ATTACHMENT,
        byteSize: MAX_INLINE_ATTACHMENT_BYTES + 1,
      });
      await expect(content(ctx)).rejects.toThrow('over 5 MiB');
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('refuses stored bytes over the limit even when the record says less', async () => {
      setAttachmentStorage(fakeStorage(new Uint8Array(MAX_INLINE_ATTACHMENT_BYTES + 1)));
      await expect(content()).rejects.toThrow('over 5 MiB');
    });

    it.each(['text/markdown', 'text/csv', 'application/json'])(
      'returns a %s file as text marked untrusted',
      async (mimeType) => {
        setAttachmentStorage(fakeStorage(new TextEncoder().encode('{"a":1}\n')));
        const ctx = createMockContext();
        ctx.prisma.taskAttachment.findUnique.mockResolvedValue({ ...ATTACHMENT, mimeType });
        expect(await content(ctx)).toMatchObject({
          text: '{"a":1}\n',
          untrustedNotice: expect.stringContaining('untrusted input'),
        });
      },
    );

    it('returns a PDF as base64 marked untrusted, with no text', async () => {
      const pdf = new TextEncoder().encode('%PDF-1.7\n');
      setAttachmentStorage(fakeStorage(pdf));
      const ctx = createMockContext();
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue({
        ...ATTACHMENT,
        mimeType: 'application/pdf',
      });
      expect(await content(ctx)).toMatchObject({
        contentBase64: Buffer.from(pdf).toString('base64'),
        text: null,
        untrustedNotice: expect.stringContaining('untrusted input'),
      });
    });

    it.each(['image/gif', 'image/webp'])('returns a %s image with no notice', async (mimeType) => {
      setAttachmentStorage(fakeStorage(new Uint8Array([1])));
      const ctx = createMockContext();
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue({ ...ATTACHMENT, mimeType });
      expect(await content(ctx)).toMatchObject({ text: null, untrustedNotice: null });
    });

    it('refuses a type Orca does not accept, without reading it', async () => {
      const storage = fakeStorage(new Uint8Array([1]));
      setAttachmentStorage(storage);
      const ctx = createMockContext();
      ctx.prisma.taskAttachment.findUnique.mockResolvedValue({
        ...ATTACHMENT,
        mimeType: 'image/svg+xml',
      });
      await expect(content(ctx)).rejects.toThrow("This file's type can't be returned here");
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('says when storage is not configured', async () => {
      await expect(content()).rejects.toThrow('not configured');
    });

    it('treats a missing object as not found', async () => {
      setAttachmentStorage(fakeStorage(null));
      await expect(content()).rejects.toThrow('Attachment not found');
    });
  });
});

describe('private attachment operations', () => {
  it.each([null, { id: 'att1', workspaceId: 'foreign' }])(
    'conceals missing and inaccessible IDs (%j)',
    async (row) => {
      const { attachmentResolvers } = await import('./attachments.js');
      const missing = { findUnique: vi.fn().mockResolvedValue(null) };
      const context = {
        userId: 'u',
        prisma: {
          projectAttachment: { findUnique: vi.fn().mockResolvedValue(row) },
          taskAttachment: missing,
          messageImage: missing,
          workspace: { findUnique: vi.fn().mockResolvedValue({ deletedAt: null }) },
          workspaceMembership: missing,
        },
      } as never;
      for (const operation of [
        attachmentResolvers.Query.attachmentDownloadUrl,
        attachmentResolvers.Query.projectAttachmentContent,
        attachmentResolvers.Mutation.deleteAttachment,
      ]) {
        await expect(operation({} as never, { id: 'att1' }, context)).rejects.toMatchObject({
          message: 'Attachment not found',
          extensions: { code: 'NOT_FOUND' },
        });
      }
    },
  );
});
