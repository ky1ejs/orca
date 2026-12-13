// Fly runs this before a deploy touches any machine (release_command in
// fly.toml, through `bun run release`): it builds the server's Prisma client
// from DATABASE_URL and queries the database, exactly as the server does
// before it listens. A URL the server would refuse, or a database it can't
// reach, fails here and stops the deploy with every machine still on the old
// release.
import { createPrismaClient, waitForDatabase } from '../db/create-prisma-client.js';

try {
  const prisma = createPrismaClient();
  try {
    await waitForDatabase(prisma);
  } finally {
    await prisma.$disconnect();
  }
  console.log('DATABASE_URL is valid and the database answers');
} catch (err) {
  // Only the reason, as the server prints it: Bun's report of an uncaught
  // error buries it in Prisma's error chain and source lines.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
