import type { Prisma } from '../__generated__/prisma/client.js';
import { lockExternalUser } from '../api/v1/external-user-lock.js';
import { validateImageAttachment, MAX_IMAGE_ATTACHMENTS } from '../api/v1/task-input.js';
import type { ImageUploadInput } from '../__generated__/graphql.js';
import { invalidInput } from '../schema/errors.js';
import { attachmentStorageKey, getAttachmentStorage } from './storage.js';

interface StoredImage {
  id: string;
  workspaceId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  storageKey: string;
}

// Keep base64 requests below the server's body limit (MAX_PUBLIC_API_BODY_BYTES).
export async function withImages<T>(
  workspaceId: string,
  inputs: readonly ImageUploadInput[] | null | undefined,
  save: (images: StoredImage[]) => Promise<T>,
): Promise<T> {
  if (!inputs?.length) return save([]);
  if (inputs.length > MAX_IMAGE_ATTACHMENTS) throw invalidInput('Select up to five images');
  if (inputs.reduce((sum, input) => sum + input.contentBase64.length, 0) > 40 * 1024 * 1024 + 16)
    throw invalidInput('Images exceed 30 MB combined');
  const storage = getAttachmentStorage();
  if (!storage) throw new Error('Attachment storage is not configured');
  const files = await Promise.all(
    inputs.map(async ({ contentBase64, mimeType }, index) => {
      const bytes = Buffer.from(contentBase64, 'base64');
      if (bytes.toString('base64') !== contentBase64) throw invalidInput('Invalid image encoding');
      const result = await validateImageAttachment(
        new File([bytes], 'image', { type: mimeType }),
        index,
      );
      if (typeof result === 'string') throw invalidInput(result);
      return result;
    }),
  );
  if (files.reduce((sum, { file }) => sum + file.size, 0) > 30 * 1024 * 1024) {
    throw invalidInput('Images exceed 30 MB combined');
  }
  const images: StoredImage[] = [];
  try {
    for (const { file, filename, mimeType } of files) {
      const id = crypto.randomUUID();
      const storageKey = attachmentStorageKey(workspaceId, id);
      images.push({ id, workspaceId, filename, mimeType, byteSize: file.size, storageKey });
      await storage.put(storageKey, file, mimeType);
    }
    return await save(images);
  } catch (error) {
    await storage.delete(images.map((image) => image.storageKey)).catch(console.error);
    throw error;
  }
}

// A purge snapshots the files under this same lock. Either our transaction
// commits before its snapshot or the tombstone forces staged file cleanup.
export async function guardTaskUpload(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  externalUserRef?: string | null,
) {
  if (!externalUserRef) return;
  await lockExternalUser(tx, workspaceId, externalUserRef);
  const deleted = await tx.deletedExternalUser.findUnique({
    where: { workspaceId_externalUserRef: { workspaceId, externalUserRef } },
  });
  if (deleted) throw invalidInput('This external user has been deleted');
}
