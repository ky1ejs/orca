import type { Prisma } from '../__generated__/prisma/client.js';
import { lockExternalUser } from '../api/v1/external-user-lock.js';
import { invalidInput } from '../schema/errors.js';

export interface StoredImage {
  id: string;
  workspaceId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  storageKey: string;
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
