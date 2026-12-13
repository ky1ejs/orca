import { createPrismaClient } from './create-prisma-client.js';

/** The server's shared Prisma client. Scripts build their own with `createPrismaClient()`. */
export const prisma = createPrismaClient();
