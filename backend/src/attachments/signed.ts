import { SignJWT, jwtVerify } from 'jose';
import { getSecret } from '../auth/jwt.js';
import type { AttachmentUpload, Prisma, PrismaClient } from '../__generated__/prisma/client.js';
import type { ServerContext } from '../context.js';
import { invalidInput } from '../schema/errors.js';
import {
  MAX_ATTACHMENTS_PER_UPLOAD,
  MAX_SIGNED_UPLOAD_TOTAL_BYTES,
  attachmentTypeForFilename,
  checkAttachmentContent,
  checkUploadCounts,
  formatMiB,
  unacceptedTypeMessage,
} from './file-types.js';
import { getAttachmentStorage, attachmentStorageKey } from './storage.js';
import type { StoredFile } from './upload.js';

const ttl = 600;
const cleanupGraceMs = 60 * 60 * 1000;
export const stageKey = (id: string) => 'pending/' + id;
export const reference = (id: string) =>
  (process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 4000)).replace(/\/$/, '') +
  '/attachments/' +
  id;

export async function signedUrl(
  method: 'GET' | 'PUT',
  id: string,
  userId: string,
  viaAgent = false,
) {
  const signature = await new SignJWT({ id, method })
    .setAudience('attachments')
    .setSubject(userId)
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('10m')
    .sign(getSecret());
  const agentOrigin = viaAgent && process.env.ATTACHMENT_LINK_ORIGIN;
  const link = agentOrigin ? new URL('/attachments/' + id, agentOrigin).href : reference(id);
  return link + '?signature=' + signature;
}

export async function verifyUrl(request: Request, id: string) {
  const signature = new URL(request.url).searchParams.get('signature');
  if (!signature) return null;
  try {
    const { payload } = await jwtVerify(signature, getSecret(), {
      audience: 'attachments',
      algorithms: ['HS256'],
    });
    return payload.method === request.method && payload.id === id ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * Stages one upload. Its type comes from the filename's extension, never from
 * the type the client declares, and its bytes are checked against that type
 * when the upload is claimed.
 */
export async function prepare(
  context: ServerContext,
  input: Pick<AttachmentUpload, 'targetType' | 'targetId' | 'filename' | 'byteSize'>,
  workspaceId: string,
) {
  if (!getAttachmentStorage()) throw invalidInput('Storage unavailable');
  const { filename, byteSize } = input;
  if (!filename.trim() || filename.length > 255 || /[\\/\p{Cc}]/u.test(filename))
    throw invalidInput('Give the file a name of up to 255 characters, with no path');
  const type = attachmentTypeForFilename(filename);
  if (!type) throw invalidInput(unacceptedTypeMessage(`"${filename}"`));
  if (byteSize < 1 || byteSize > type.maxBytes)
    throw invalidInput(
      `"${filename}" must be 1 byte to ${formatMiB(type.maxBytes)}, the limit for ${type.mimeType}`,
    );
  const { mimeType } = type;
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ttl * 1000);
  const uploadUrl = await signedUrl('PUT', id, context.userId, context.viaAgent);
  // Keep the stage scheduled even on success. The PUT can be replayed
  // until expiry, and a slow PUT may still be finishing then.
  await context.prisma.$transaction([
    context.prisma.attachmentUpload.create({
      data: { ...input, mimeType, id, userId: context.userId, workspaceId, expiresAt },
    }),
    context.prisma.attachmentGarbage.create({
      data: { storageKey: stageKey(id), after: new Date(expiresAt.getTime() + cleanupGraceMs) },
    }),
  ]);
  return {
    uploadId: id,
    uploadUrl,
    method: 'PUT',
    requiredHeaders: { contentType: mimeType },
    expiresAt,
  };
}

type Consume = (tx: Prisma.TransactionClient) => Promise<void>;
export async function staged<T>(
  context: ServerContext,
  workspaceId: string,
  targetType: string,
  targetId: string,
  ids: readonly string[] | null | undefined,
  save: (rows: StoredFile[], consume: Consume) => Promise<T>,
  replay?: (attachmentIds: string[]) => Promise<T>,
) {
  if (!ids?.length) return save([], async () => {});
  if (ids.length > MAX_ATTACHMENTS_PER_UPLOAD || new Set(ids).size !== ids.length)
    throw invalidInput(`Select up to ${MAX_ATTACHMENTS_PER_UPLOAD} unique uploads`);
  const { prisma, userId } = context;
  const storage = getAttachmentStorage();
  if (!storage) throw invalidInput('Storage unavailable');
  const where = { userId, workspaceId, targetType, targetId };
  const pending = await prisma.attachmentUpload.findMany({
    where: {
      ...where,
      id: { in: [...ids] },
      OR: [{ attachmentId: { not: null } }, { expiresAt: { gt: new Date() } }],
    },
  });
  if (pending.length !== ids.length) throw invalidInput('Uploads not found or expired');
  // Counts and the total come from the staged records, before any bytes are read.
  const tooMany = checkUploadCounts(pending, MAX_SIGNED_UPLOAD_TOTAL_BYTES);
  if (tooMany) throw invalidInput(tooMany);
  // A response can be lost after commit. Never mix claimed and fresh IDs,
  // or run the original transaction and its notifications twice.
  const claimed = pending.flatMap((row) => (row.attachmentId ? [row.attachmentId] : []));
  if (claimed.length) {
    if (claimed.length !== ids.length || !replay) throw invalidInput('Upload already used');
    return replay(claimed);
  }
  const rows: StoredFile[] = [];
  for (const uploadId of ids) {
    const { mimeType, byteSize, filename } = pending.find((p) => p.id === uploadId)!;
    const key = stageKey(uploadId);
    const data = await (storage.readPending?.(key, byteSize, mimeType) ?? storage.get(key));
    if (!data || data.length !== byteSize) throw invalidInput('Missing or incorrect upload size');
    const file = new File([data], filename, { type: mimeType });
    // Checked again by content, against the type the name gave it at prepare.
    // A record staged before these rules may name a type Orca no longer takes.
    const type = attachmentTypeForFilename(filename);
    if (type?.mimeType !== mimeType) throw invalidInput(unacceptedTypeMessage(`"${filename}"`));
    const error = await checkAttachmentContent(file, type, `"${filename}"`);
    if (error) throw invalidInput(error);
    const id = crypto.randomUUID();
    const storageKey = attachmentStorageKey(workspaceId, id);
    // Reserve cleanup before writing. Only the winning transaction cancels it.
    await prisma.attachmentGarbage.create({
      data: { storageKey, after: new Date(Date.now() + cleanupGraceMs) },
    });
    await storage.put(storageKey, file, mimeType);
    rows.push({ id, workspaceId, filename, mimeType, byteSize, storageKey });
  }
  return save(rows, async (tx) => {
    await tx.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId, userId }, workspace: { deletedAt: null } },
    });
    for (const [i, id] of ids.entries()) {
      await tx.attachmentUpload.update({
        where: { ...where, id, attachmentId: null, expiresAt: { gt: new Date() } },
        data: { attachmentId: rows[i].id },
      });
      await tx.attachmentGarbage.delete({
        where: { storageKey: rows[i].storageKey, after: { gt: new Date() } },
      });
    }
  });
}

export async function sweepUploads(prisma: PrismaClient) {
  const storage = getAttachmentStorage();
  if (!storage) return;
  await prisma.attachmentUpload.deleteMany({
    where: { expiresAt: { lt: new Date(Date.now() - cleanupGraceMs) } },
  });
  const garbage = await prisma.attachmentGarbage.findMany({
    where: { after: { lt: new Date() } },
    orderBy: { after: 'asc' },
    take: 100,
  });
  for (const { storageKey } of garbage) {
    try {
      await storage.delete([storageKey]);
      await prisma.attachmentGarbage.deleteMany({ where: { storageKey } });
    } catch {
      // Move failed keys behind the rest of the backlog, even when the
      // first hundred all fail. Never log storage errors containing URLs.
      await prisma.attachmentGarbage.updateMany({
        where: { storageKey },
        data: { after: new Date(Date.now() + 5 * 60 * 1000) },
      });
      console.error('Attachment cleanup deferred one object');
    }
  }
}
