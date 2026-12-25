import { print } from 'graphql';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import {
  PrepareAttachmentUploadDocument,
  FinalizeAttachmentUploadDocument,
  DeleteAttachmentDocument,
} from './__generated__/generated.js';
import { getToken, GRAPHQL_URL } from './client.js';
import { attachmentTypeOf } from '../attachments/attachment-types.js';

async function mutate<T, V>(document: TypedDocumentNode<T, V>, variables: NoInfer<V>): Promise<T> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await getToken()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: print(document), variables }),
  });
  const result = (await response.json()) as { data: T; errors?: { message: string }[] };
  if (!response.ok || result.errors)
    throw new Error(result.errors?.[0]?.message ?? 'Attachment request failed');
  return result.data;
}

/**
 * Stages each file and PUTs it with the Content-Type the server chose. The
 * server takes the type from the file's name; the type sent is only for it to
 * read the same way, as older servers needed one.
 */
export async function uploadFiles(targetType: string, targetId: string, files: File[]) {
  return Promise.all(
    files.map(async (file) => {
      const { prepareAttachmentUpload: ticket } = await mutate(PrepareAttachmentUploadDocument, {
        targetType,
        targetId,
        filename: file.name,
        mimeType: attachmentTypeOf(file)?.mimeType ?? file.type,
        byteSize: file.size,
      });
      const result = await fetch(ticket.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': ticket.requiredHeaders.contentType },
        body: file,
        credentials: 'omit',
        redirect: 'error',
      });
      if (!result.ok) throw new Error('Upload failed');
      return ticket.uploadId;
    }),
  );
}

// Each mounted project picker owns its retry state. A lost response may
// mean the server committed, so replay the claim with the original ID.
export function createProjectUploader() {
  const pending = new WeakMap<File, string>();
  return async (projectId: string, file: File) => {
    let uploadId = pending.get(file);
    if (!uploadId) {
      const [id] = await uploadFiles('PROJECT', projectId, [file]);
      uploadId = id;
      pending.set(file, id);
    }
    await mutate(FinalizeAttachmentUploadDocument, { uploadId });
    pending.delete(file);
  };
}

export function removeAttachment(id: string) {
  return mutate(DeleteAttachmentDocument, { id });
}

// Reuse tickets only for an unchanged submission. Weak keys let removed
// files and completed submissions be collected with their picker.
export function createBatchUploader() {
  const batches = new WeakMap<
    File,
    { targetType: string; targetId: string; body: string; files: File[]; ids: string[] }
  >();
  return async (targetType: string, targetId: string, files: File[], body = '') => {
    const batch = batches.get(files[0]);
    if (
      batch &&
      batch.targetType === targetType &&
      batch.targetId === targetId &&
      batch.body === body &&
      batch.files.length === files.length &&
      batch.files.every((file, i) => file === files[i])
    )
      return batch.ids;
    const ids = await uploadFiles(targetType, targetId, files);
    batches.set(files[0], { targetType, targetId, body, files, ids });
    return ids;
  };
}
