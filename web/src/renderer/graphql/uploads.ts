import { getToken, GRAPHQL_URL } from './client.js';

async function mutate<T>(query: string, variables: object): Promise<T> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await getToken()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const result = (await response.json()) as { data: T; errors?: { message: string }[] };
  if (!response.ok || result.errors)
    throw new Error(result.errors?.[0]?.message ?? 'Attachment request failed');
  return result.data;
}

export async function uploadImages(targetType: string, targetId: string, files: File[]) {
  return Promise.all(
    files.map(async (file) => {
      const { prepareAttachmentUpload: ticket } = await mutate<{
        prepareAttachmentUpload: {
          uploadId: string;
          uploadUrl: string;
          requiredHeaders: { contentType: string };
        };
      }>(
        `mutation Prepare($targetType:String!,$targetId:ID!,$filename:String!,$mimeType:String!,$byteSize:Int!){
 prepareAttachmentUpload(targetType:$targetType,targetId:$targetId,filename:$filename,mimeType:$mimeType,byteSize:$byteSize){uploadId uploadUrl requiredHeaders{contentType}}}`,
        { targetType, targetId, filename: file.name, mimeType: file.type, byteSize: file.size },
      );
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

export function finalizeImage(uploadId: string) {
  return mutate(
    'mutation Finalize($uploadId:ID!){finalizeAttachmentUpload(uploadId:$uploadId){id}}',
    { uploadId },
  );
}

export function removeImage(id: string) {
  return mutate('mutation Remove($id:ID!){deleteAttachment(id:$id)}', { id });
}
