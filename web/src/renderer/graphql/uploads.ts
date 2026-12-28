import { print } from 'graphql';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import {
  PrepareAttachmentUploadDocument,
  FinalizeAttachmentUploadDocument,
  DeleteAttachmentDocument,
} from './__generated__/generated.js';
import { getToken, GRAPHQL_URL } from './client.js';
import { attachmentTypeOf } from '../attachments/attachment-types.js';

class AttachmentRequestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function uploadFailure(error: unknown) {
  if (error instanceof AttachmentRequestError)
    return { reason: error.message, retryable: error.retryable };
  return { reason: 'Could not reach Orca. Check your connection and try again.', retryable: true };
}

async function mutate<T, V>(document: TypedDocumentNode<T, V>, variables: NoInfer<V>): Promise<T> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await getToken()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: print(document), variables }),
  });
  const result = (await response.json().catch(() => null)) as {
    data: T;
    errors?: { message: string; extensions?: { code?: string } }[];
  } | null;
  if (!response.ok || !result || result.errors?.length) {
    const error = result?.errors?.[0];
    const permanent = ['BAD_USER_INPUT', 'FORBIDDEN', 'UNAUTHENTICATED', 'NOT_FOUND'].includes(
      error?.extensions?.code ?? '',
    );
    throw new AttachmentRequestError(
      error?.message ?? 'Attachment request failed.',
      !permanent && (response.ok || response.status >= 500 || response.status === 429),
      error?.extensions?.code,
    );
  }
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
      if (!result.ok) {
        throw new AttachmentRequestError(
          result.status === 403 ? 'The upload link expired.' : 'Could not send the file.',
          result.status === 403 || result.status === 429 || result.status >= 500,
        );
      }
      return ticket.uploadId;
    }),
  );
}

// Each mounted attachment section owns its retry state. A lost response may
// mean the server committed, so replay the claim with the original ID.
export function createAttachmentUploader() {
  const pending = new WeakMap<File, string>();
  return async (targetType: 'PROJECT' | 'TASK', targetId: string, file: File) => {
    let uploadId = pending.get(file);
    if (!uploadId) {
      const [id] = await uploadFiles(targetType, targetId, [file]);
      uploadId = id;
      pending.set(file, id);
    }
    try {
      const result = await mutate(FinalizeAttachmentUploadDocument, { uploadId });
      pending.delete(file);
      return result.finalizeAttachmentUpload.id;
    } catch (error) {
      // Expired staging can be sent again, while ambiguous failures must replay the claim.
      if (
        error instanceof AttachmentRequestError &&
        error.code === 'BAD_USER_INPUT' &&
        error.message === 'Uploads not found or expired'
      ) {
        pending.delete(file);
        throw new AttachmentRequestError('The upload link expired.', true);
      }
      throw error;
    }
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
