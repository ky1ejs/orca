import type { PrismaClient } from './__generated__/prisma/client.js';
import type { pubsub } from './pubsub.js';
import type { Loaders } from './loaders.js';

export type PubSubLike = typeof pubsub;

export interface ServerContext {
  prisma: PrismaClient;
  pubsub: PubSubLike;
  userId: string;
  loaders: Loaders;
  /** The client's IP for HTTP requests behind Fly's proxy; used to limit sign-in attempts. */
  clientIp?: string | null;
  /**
   * True when the request came through the remote MCP server: an agent acting
   * as userId rather than the person in the app. Notification emails use it.
   */
  viaAgent?: boolean;
}
