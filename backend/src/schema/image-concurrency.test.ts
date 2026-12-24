import { afterEach, expect, it, vi } from 'vitest';
import { setAttachmentStorage } from '../attachments/storage.js';
import { withTransactions } from '../test-support/transactions.js';
import { commentResolvers } from './comment.js';
import { decisionResolvers } from './decision.js';
import { attachmentResolvers } from './attachments.js';

afterEach(() => setAttachmentStorage(null));
const uploadIds = ['upload'];
function pendingUpload() {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const remove = vi.fn().mockResolvedValue(undefined);
  const put = vi.fn(async (_key: string) => {
    started.resolve();
    await release.promise;
  });
  setAttachmentStorage({
    kind: 'filesystem',
    put,
    get: vi.fn().mockResolvedValue(Buffer.from('iVBORw0KGgo=', 'base64')),
    delete: remove,
  });
  return { started: started.promise, finish: () => release.resolve(), remove, put };
}
const access = () => ({
  workspace: { findUnique: vi.fn().mockResolvedValue({ id: 'ws', deletedAt: null }) },
  attachmentUpload: {
    findMany: vi
      .fn()
      .mockResolvedValue([
        { id: 'upload', filename: 'image.png', mimeType: 'image/png', byteSize: 8 },
      ]),
    update: vi.fn(),
  },
  attachmentGarbage: { create: vi.fn(), delete: vi.fn() },
  workspaceMembership: {
    findUniqueOrThrow: vi.fn(),
    findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }),
  },
});

it.each(['task', 'comment'])(
  'cleans up a %s image when a purge wins during storage',
  async (kind) => {
    const upload = pendingUpload();
    const prisma = withTransactions({
      ...access(),
      task: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: 't', workspaceId: 'ws', externalUserRef: 'customer' }),
      },
      $executeRaw: vi.fn(),
      deletedExternalUser: { findUnique: vi.fn().mockResolvedValue(null) },
    });
    const ctx = { prisma, userId: 'u' } as never;
    const result =
      kind === 'task'
        ? attachmentResolvers.Mutation.attachUploadedImages(
            {} as never,
            { taskId: 't', uploadIds },
            ctx,
          )
        : commentResolvers.Mutation.addComment(
            {} as never,
            { input: { taskId: 't', body: 'test', uploadIds } },
            ctx,
          );
    await upload.started;
    prisma.deletedExternalUser.findUnique.mockResolvedValue({ externalUserRef: 'customer' });
    upload.finish();
    await expect(result).rejects.toThrow('external user has been deleted');
    expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), 'ws:customer');
    expect(prisma.$executeRaw).toHaveBeenCalledBefore(prisma.deletedExternalUser.findUnique);
    expect(prisma.attachmentGarbage.create).toHaveBeenCalledWith({
      data: { storageKey: upload.put.mock.calls[0][0], after: expect.any(Date) },
    });
    expect(prisma.attachmentGarbage.delete).not.toHaveBeenCalled();
  },
);

it('rejects an answer if the question was edited during storage', async () => {
  const upload = pendingUpload();
  const updatedAt = new Date(1000);
  const decision = {
    id: 'd',
    workspaceId: 'ws',
    status: 'OPEN',
    deciderId: 'u',
    options: [],
    updatedAt,
  };
  const prisma = withTransactions({
    ...access(),
    decision: {
      findUnique: vi.fn().mockResolvedValue({ ...decision }),
      updateMany: vi.fn(({ where }) =>
        Promise.resolve({ count: where.updatedAt === decision.updatedAt ? 1 : 0 }),
      ),
    },
  });
  const result = decisionResolvers.Mutation.answerDecision(
    {} as never,
    { id: 'd', input: { answer: 'Yes', ifUpdatedAt: updatedAt, uploadIds } },
    { prisma, userId: 'u' } as never,
  );
  await upload.started;
  decision.updatedAt = new Date(2000);
  upload.finish();
  await expect(result).rejects.toThrow('decision changed');
  expect(prisma.decision.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: 'd', status: 'OPEN', deciderId: 'u', updatedAt } }),
  );
  expect(prisma.attachmentGarbage.create).toHaveBeenCalledWith({
    data: { storageKey: upload.put.mock.calls[0][0], after: expect.any(Date) },
  });
  expect(prisma.attachmentGarbage.delete).not.toHaveBeenCalled();
});

it.each(['task', 'comment'])(
  'publishes current task state after a delayed %s upload',
  async (kind) => {
    const upload = pendingUpload();
    const task = {
      id: 't',
      workspaceId: 'ws',
      status: 'TODO',
      title: 'Example',
      updatedAt: new Date(),
    };
    const prisma = withTransactions({
      ...access(),
      $queryRaw: vi.fn().mockResolvedValue([{ updatedAt: task.updatedAt }]),
      task: {
        findUnique: vi.fn().mockResolvedValue({ ...task }),
        findUniqueOrThrow: vi.fn(async () => ({ ...task })),
      },
      taskAttachment: { createMany: vi.fn() },
      comment: {
        create: vi.fn().mockResolvedValue({
          id: 'c',
          workspaceId: 'ws',
          taskId: 't',
          body: 'test',
          createdAt: new Date(),
        }),
      },
    });
    const publish = vi.fn();
    const ctx = {
      prisma,
      userId: 'u',
      pubsub: { publish },
      loaders: { attachmentsByTaskId: { clear: vi.fn() } },
    } as never;
    const result =
      kind === 'task'
        ? attachmentResolvers.Mutation.attachUploadedImages(
            {} as never,
            { taskId: 't', uploadIds },
            ctx,
          )
        : commentResolvers.Mutation.addComment(
            {} as never,
            { input: { taskId: 't', body: 'test', uploadIds } },
            ctx,
          );
    await upload.started;
    task.status = 'DONE';
    upload.finish();
    await result;
    expect(prisma.$queryRaw).toHaveBeenCalledBefore(prisma.task.findUniqueOrThrow);
    expect(publish).toHaveBeenCalledWith(
      'taskChanged',
      expect.objectContaining({ status: 'DONE' }),
    );
  },
);
