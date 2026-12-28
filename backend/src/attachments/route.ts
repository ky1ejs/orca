import { verifyUrl, stageKey } from './signed.js';
import type { PrismaClient } from '../__generated__/prisma/client.js';
import { verifyJwt } from '../auth/jwt.js';
import { requireTaskAccess, requireWorkspaceAccess } from '../auth/workspace.js';
import { MAX_ATTACHMENT_BYTES, attachmentKind } from './file-types.js';
import { getAttachmentStorage } from './storage.js';
import { webAppOrigin } from '../http-origin.js';

export const ATTACHMENT_PATH_PREFIX = '/attachments/';
export const ATTACHMENT_LINK_PATH_PREFIX = '/_attachments/';

/** A desktop-copied link hands the ID to the configured web app. */
export function handleAttachmentLink(request: Request, pathname: string): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return textResponse(405, 'Method not allowed');
  const origin = webAppOrigin();
  const id = pathname.slice(ATTACHMENT_LINK_PATH_PREFIX.length);
  if (!origin || !/^[a-z0-9-]+$/i.test(id)) return textResponse(404, 'Attachment page unavailable');
  return new Response(null, {
    status: 302,
    headers: { Location: new URL(pathname, origin).href, 'Cache-Control': 'no-store' },
  });
}

/**
 * Largest file this route reads. Uploads are capped below this, so only a bad
 * record reaches it; the cap keeps one request from buffering an unbounded file.
 */
const MAX_SERVED_ATTACHMENT_BYTES = MAX_ATTACHMENT_BYTES + 2 * 1024 * 1024;

// The desktop app's renderer calls this from another origin with a bearer
// token. No cookies are involved, so any origin may call it: the token is the
// only credential.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
};

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/**
 * The headers that say how a browser may treat a file. Only the image types
 * Orca accepts are shown inline. Everything else downloads, so a browser never
 * renders a file someone attached, and a sandbox policy keeps it from running
 * script or reaching the origin even if it were opened. Stored text is checked
 * as UTF-8 on upload, so it's served as such.
 */
function servedHeaders(mimeType: string, filename: string): Record<string, string> {
  const kind = attachmentKind(mimeType);
  const disposition = (inline: boolean) =>
    `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^\w.-]/g, '_')}"`;
  if (kind === 'IMAGE')
    return { 'Content-Type': mimeType, 'Content-Disposition': disposition(true) };
  const contentType =
    kind === 'TEXT'
      ? `${mimeType}; charset=utf-8`
      : kind === 'PDF'
        ? mimeType
        : 'application/octet-stream';
  return {
    'Content-Type': contentType,
    'Content-Disposition': disposition(false),
    'Content-Security-Policy': 'sandbox',
  };
}

async function authenticatedUserId(request: Request, prisma: PrismaClient): Promise<string | null> {
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const { sub } = await verifyJwt(header.slice('Bearer '.length));
    if (!sub) return null;
    const user = await prisma.user.findUnique({ where: { id: sub }, select: { id: true } });
    return user ? sub : null;
  } catch {
    return null;
  }
}

/**
 * Serves `GET /attachments/:id` to members of the attachment's workspace,
 * authenticated with a session JWT. API keys and OAuth tokens are refused.
 * A missing attachment and one in a workspace the caller can't see both get
 * 404.
 */
export function createAttachmentHandler(prisma: PrismaClient) {
  return async (request: Request, pathname: string): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const id = pathname.slice(ATTACHMENT_PATH_PREFIX.length);
    const signed = await verifyUrl(request, id);
    if (request.method === 'PUT') {
      if (!signed) return textResponse(403, 'Invalid upload URL');
      const storage = getAttachmentStorage();
      const pending = await prisma.attachmentUpload.findUnique({
        where: { id, userId: signed, attachmentId: null, expiresAt: { gt: new Date() } },
      });
      if (!pending) return textResponse(403, 'Upload expired');
      if (!storage) return textResponse(503, 'Attachment storage is not configured');
      if (
        request.headers.get('content-type') !== pending.mimeType ||
        Number(request.headers.get('content-length')) !== pending.byteSize
      )
        return textResponse(400, 'Incorrect headers');
      const body = await request.blob();
      if (body.size !== pending.byteSize) return textResponse(400, 'Incorrect size');
      try {
        await storage.put(stageKey(id), body, pending.mimeType);
      } catch {
        // Storage errors can include private URLs. Keep them out of replies and logs.
        console.error('Attachment staging write failed');
        return textResponse(502, 'Attachment storage error');
      }
      return textResponse(200, 'OK');
    }
    if (request.method !== 'GET') return textResponse(405, 'Method not allowed');

    const userId = signed ?? (await authenticatedUserId(request, prisma));
    if (!userId) return textResponse(401, 'Missing or invalid authentication');

    const attachment = id ? await prisma.taskAttachment.findUnique({ where: { id } }) : null;
    // A task attachment, a file on a comment or decision answer, or a
    // project's file.
    const file =
      attachment ??
      (id
        ? ((await prisma.messageImage.findUnique({ where: { id } })) ??
          (await prisma.projectAttachment.findUnique({ where: { id } })))
        : null);
    if (!file) return textResponse(404, 'Attachment not found');
    try {
      if (attachment) await requireTaskAccess(prisma, attachment.taskId, userId);
      else await requireWorkspaceAccess(prisma, file.workspaceId, userId);
    } catch {
      return textResponse(404, 'Attachment not found');
    }

    const storage = getAttachmentStorage();
    if (!storage) return textResponse(503, 'Attachment storage is not configured');
    if (file.byteSize > MAX_SERVED_ATTACHMENT_BYTES) {
      return textResponse(413, 'Attachment is too large to serve');
    }
    // A storage failure gets a response from here, with the CORS headers, rather
    // than Bun's default 500, which the renderer would see as a network error.
    let data: Uint8Array<ArrayBuffer> | null;
    try {
      data = await storage.get(file.storageKey);
    } catch (error) {
      console.error(`attachment ${file.id}: storage read failed`, error);
      return textResponse(502, 'Attachment storage error');
    }
    if (!data) {
      console.error(`attachment ${file.id}: no object at its storage key`);
      return textResponse(404, 'Attachment not found');
    }

    return new Response(data, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        ...servedHeaders(file.mimeType, file.filename),
        'Access-Control-Expose-Headers': 'Content-Disposition',
        'Content-Length': String(data.byteLength),
        'X-Content-Type-Options': 'nosniff',
        // Never cached: access can be revoked, and these may hold personal data.
        'Cache-Control': 'private, no-store',
      },
    });
  };
}
