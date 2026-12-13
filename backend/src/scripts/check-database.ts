// Fly runs this before a deploy touches any machine (release_command in
// fly.toml, through `bun run release`): it builds the server's Prisma client
// from DATABASE_URL and queries the database, exactly as the server does
// before it listens. A URL the server would refuse, or a database it can't
// reach, fails here and stops the deploy with every machine still on the old
// release.
import { createPrismaClient, waitForDatabase } from '../db/create-prisma-client.js';

const prisma = createPrismaClient();
try {
  await waitForDatabase(prisma);
  console.log('DATABASE_URL is valid and the database answers');
} finally {
  await prisma.$disconnect();
}
