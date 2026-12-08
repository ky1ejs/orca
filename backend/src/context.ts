import type { PrismaClient } from '@prisma/client';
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
}
