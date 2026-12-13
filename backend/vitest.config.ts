import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Vitest runs on Node, which doesn't load .env, and since Prisma 7 the client
// doesn't either. Load backend/.env (written by scripts/bootstrap) so tests
// that open their own Prisma client find DATABASE_URL. Variables already set,
// as in CI, win.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
});
