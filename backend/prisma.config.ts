import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI (generate, migrate) reads this file and, since Prisma 7, no
// longer loads .env itself. `bunx prisma` runs the CLI on Node, which doesn't
// either, so load backend/.env here. Variables already set (CI, Fly) win.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Migrations need a direct connection: DIRECT_DATABASE_URL when
    // DATABASE_URL goes through a pooler, otherwise DATABASE_URL. Undefined is
    // fine for `prisma generate`, which needs no database.
    url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL,
  },
});
