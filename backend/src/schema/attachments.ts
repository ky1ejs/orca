import { GraphQLError } from 'graphql';
import { readAttachmentContent, withKind } from './task-attachment.js';
import type { MutationResolvers, QueryResolvers } from '../__generated__/graphql.js';
import type { ServerContext } from '../context.js';
import {
  requireProjectAccess,
  requireTaskAccess,
  requireWorkspaceAccess,
} from '../auth/workspace.js';
import { requireDecisionAccess } from './decision.js';
import { invalidInput } from './errors.js';
import { lockForUpdate } from './guarded-update.js';
import { writeChange } from '../changes.js';
import { prepare, reference, signedUrl, staged } from '../attachments/signed.js';
import { guardTaskUpload } from '../attachments/upload.js';

async function owner(c: ServerContext, type: string, id: string) {
  const { prisma, userId } = c;
  switch (type) {
    case 'PROJECT':
    case 'PROJECT_COMMENT':
      return (await requireProjectAccess(prisma, id, userId)).project;
    case 'TASK':
    case 'TASK_COMMENT':
      return (await requireTaskAccess(prisma, id, userId)).task;
    case 'DECISION_COMMENT':
    case 'DECISION_ANSWER': {
      const { decision } = await requireDecisionAccess(prisma, id, userId);
      if (
        type === 'DECISION_ANSWER' &&
        (decision.deciderId !== userId || decision.status !== 'OPEN')
      )
        throw invalidInput('Cannot answer decision');
      return decision;
    }
    default:
      throw invalidInput('Unknown attachment target');
  }
}

async function attach(c: ServerContext, type: string, id: string, ids: string[]) {
  const parent = await owner(c, type, id);
  const { workspaceId } = parent;
  if (!ids.length) throw invalidInput('Missing uploads');
  return staged(
    c,
    workspaceId,
    type,
    id,
    ids,
    async (rows, consume) => {
      if (type === 'PROJECT') {
        return writeChange(c, 'projectChanged', async (tx) => {
          await lockForUpdate(tx, 'Project', id);
          await consume(tx);
          await tx.projectAttachment.createMany({
            data: rows.map((row) => ({ ...row, projectId: id })),
          });
          return tx.project.findUniqueOrThrow({ where: { id } });
        });
      }
      return writeChange(c, 'taskChanged', async (tx) => {
        await guardTaskUpload(
          tx,
          workspaceId,
          'externalUserRef' in parent ? parent.externalUserRef : null,
        );
        await lockForUpdate(tx, 'Task', id);
        await consume(tx);
        await tx.taskAttachment.createMany({ data: rows.map((row) => ({ ...row, taskId: id })) });
        c.loaders.attachmentsByTaskId.clear(id);
        return tx.task.findUniqueOrThrow({ where: { id } });
      });
    },
    type === 'TASK'
      ? async (attachmentIds) => {
          const task = await c.prisma.task.findFirst({
            where: {
              id,
              workspaceId,
              AND: attachmentIds.map((attachmentId) => ({
                attachments: { some: { id: attachmentId } },
              })),
            },
          });
          if (!task) throw invalidInput('Task attachments no longer available');
          return task;
        }
      : undefined,
  );
}

async function readable(c: ServerContext, id: string) {
  const { prisma, userId } = c;
  const row =
    (await prisma.projectAttachment.findUnique({ where: { id } })) ??
    (await prisma.taskAttachment.findUnique({ where: { id } })) ??
    (await prisma.messageImage.findUnique({ where: { id } }));
  const unavailable = () =>
    new GraphQLError('Attachment not found', { extensions: { code: 'NOT_FOUND' } });
  if (!row) throw unavailable();
  try {
    await requireWorkspaceAccess(prisma, row.workspaceId, userId);
  } catch (error) {
    if (error instanceof GraphQLError && error.extensions.code === 'NOT_FOUND') throw unavailable();
    throw error;
  }
  return row;
}

export const attachmentResolvers = {
  Mutation: {
    prepareAttachmentUpload: async (_, { targetType, targetId, filename, byteSize }, c) => {
      const parent = await owner(c, targetType, targetId);
      return prepare(
        c,
        { targetType, targetId: parent.id, filename, byteSize },
        parent.workspaceId,
      );
    },
    attachUploadedImages: async (_, { taskId, uploadIds }, c) => {
      await attach(c, 'TASK', taskId, uploadIds);
      return c.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    },
    finalizeAttachmentUpload: async (_, { uploadId }, c) => {
      const where = { id: uploadId, userId: c.userId };
      const pending = await c.prisma.attachmentUpload.findUniqueOrThrow({ where });
      const { targetType, targetId } = pending;
      if (!['TASK', 'PROJECT'].includes(targetType))
        throw invalidInput('Submit uploadIds with the comment or answer');
      const parent = await owner(c, targetType, targetId);
      if (parent.workspaceId !== pending.workspaceId) throw invalidInput('Invalid target');
      if (!pending.attachmentId) {
        try {
          await attach(c, targetType, targetId, [uploadId]);
        } catch (error) {
          // Another finalizer may have committed while we were copying bytes.
          if (!(await c.prisma.attachmentUpload.findUnique({ where }))?.attachmentId) throw error;
        }
      }
      const { attachmentId } = await c.prisma.attachmentUpload.findUniqueOrThrow({ where });
      const row = await readable(c, attachmentId!);
      if (!('createdAt' in row)) throw invalidInput('Invalid attachment');
      return withKind({ ...row, targetType, targetId, reference: reference(row.id) });
    },
    deleteAttachment: async (_, { id }, c) => {
      const row = await readable(c, id);
      if ('projectId' in row) {
        await writeChange(c, 'projectChanged', async (tx) => {
          await tx.projectAttachment.delete({ where: { id } });
          return tx.project.findUniqueOrThrow({ where: { id: row.projectId } });
        });
      } else if ('taskId' in row) {
        await writeChange(c, 'taskChanged', async (tx) => {
          await tx.taskAttachment.delete({ where: { id } });
          c.loaders.attachmentsByTaskId.clear(row.taskId);
          return tx.task.findUniqueOrThrow({ where: { id: row.taskId } });
        });
      } else throw invalidInput('Message history is immutable');
      return true;
    },
  } satisfies Pick<
    MutationResolvers,
    | 'prepareAttachmentUpload'
    | 'attachUploadedImages'
    | 'finalizeAttachmentUpload'
    | 'deleteAttachment'
  >,
  Query: {
    attachmentDownloadUrl: async (_, { id }, c) => {
      await readable(c, id);
      return signedUrl('GET', id, c.userId, c.viaAgent);
    },
    projectAttachment: async (_, { id }, c) => {
      const row = await readable(c, id);
      if (!('projectId' in row)) throw invalidInput('Project attachment unavailable');
      return withKind({ ...row, reference: reference(row.id) });
    },
    projectAttachmentContent: async (_, { id }, c) => {
      const row = await readable(c, id);
      if (!('projectId' in row)) throw invalidInput('Project attachment unavailable');
      return { mimeType: row.mimeType, ...(await readAttachmentContent(row)) };
    },
  } satisfies Pick<
    QueryResolvers,
    'attachmentDownloadUrl' | 'projectAttachment' | 'projectAttachmentContent'
  >,
};
