import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../__generated__/prisma/client.js';

// Prisma 6's engine gave up on a new connection after 5 seconds; node-postgres
// waits forever by default. Keep the old limit so an unreachable database
// fails a request instead of hanging it.
const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * A Prisma client on DATABASE_URL through node-postgres. Scripts and tests
 * that need their own client call this; the server shares `prisma`.
 */
export function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS }),
  });
}

export const prisma = createPrismaClient();
