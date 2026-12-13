import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.js';

export function createDb(
  sqliteDb: Database.Database,
  migrationsFolder: string,
): BetterSQLite3Database<typeof schema> {
  const d = drizzle(sqliteDb, { schema });
  migrate(d, { migrationsFolder });
  return d;
}
