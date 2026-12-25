import type { PrismaClient } from '../../__generated__/prisma/client.js';
import type { PubSubLike } from '../../context.js';
import { MAX_PUBLIC_API_TOTAL_BYTES } from '../../attachments/file-types.js';
import { apiError } from './http.js';
import { handleCreateTask } from './tasks.js';
import { handlePurgeExternalTasks } from './external-tasks.js';

export const PUBLIC_API_PREFIX = '/api/v1/';

/**
 * Largest request the public API accepts: attachments up to their 50 MiB total
 * (MAX_PUBLIC_API_TOTAL_BYTES), plus 2 MiB for the JSON and the multipart framing.
 */
export const MAX_PUBLIC_API_BODY_BYTES = MAX_PUBLIC_API_TOTAL_BYTES + 2 * 1024 * 1024;

/**
 * The public API, for other services authenticated with an API key. It sends
 * no CORS headers: callers are servers, not browsers.
 */
export function createPublicApiHandler(deps: { prisma: PrismaClient; pubsub: PubSubLike }) {
  return async (request: Request, url: URL): Promise<Response> => {
    try {
      const route = url.pathname.slice(PUBLIC_API_PREFIX.length);

      if (route === 'tasks') {
        if (request.method !== 'POST') return apiError(405, 'method_not_allowed', 'Use POST');
        const length = request.headers.get('content-length');
        if (!length) return apiError(411, 'length_required', 'Content-Length is required');
        if (Number(length) > MAX_PUBLIC_API_BODY_BYTES) {
          return apiError(
            413,
            'payload_too_large',
            `The request is over ${MAX_PUBLIC_API_BODY_BYTES / 1024 / 1024} MiB`,
          );
        }
        return await handleCreateTask(request, deps);
      }

      if (route === 'external-tasks') {
        if (request.method !== 'DELETE') return apiError(405, 'method_not_allowed', 'Use DELETE');
        return await handlePurgeExternalTasks(request, url, deps);
      }

      return apiError(404, 'not_found', 'No such endpoint');
    } catch (error) {
      console.error('public api: unexpected error', error);
      return new Response(
        JSON.stringify({ error: { code: 'internal', message: 'Internal error; retry later' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      );
    }
  };
}
