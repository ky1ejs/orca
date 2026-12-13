import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../__generated__/prisma/client.js';

type PoolConfig = Extract<ConstructorParameters<typeof PrismaPg>[0], { connectionString?: string }>;
type AdapterOptions = NonNullable<ConstructorParameters<typeof PrismaPg>[1]>;

// Prisma 6 gave up opening a connection after connect_timeout (5 s) and
// waiting for a free one after pool_timeout (10 s). pg-pool has one timer,
// connectionTimeoutMillis, for both, so it gets the longer of the two: no
// request that Prisma 6 would have served fails sooner. node-postgres
// otherwise waits forever.
const DEFAULT_CONNECT_TIMEOUT_SECONDS = 5;
const DEFAULT_POOL_TIMEOUT_SECONDS = 10;

// Parameters Prisma 6 read for its own engine. node-postgres would ignore
// them or, for the TLS ones, read them differently. Each is mapped below,
// dropped because the adapter makes it moot, or refused.
const PRISMA_ONLY_PARAMS = [
  'schema',
  'connection_limit',
  'connect_timeout',
  'pool_timeout',
  'socket_timeout',
  'max_connection_lifetime',
  'max_idle_connection_lifetime',
  'sslaccept',
  // The adapter doesn't cache prepared statements (no statementNameGenerator),
  // which is all these two changed, so they are safe to drop.
  'pgbouncer',
  'statement_cache_size',
] as const;

const UNSUPPORTED_PARAMS: Record<string, string> = {
  sslidentity: 'node-postgres takes no PKCS#12 identity; use sslcert and sslkey (PEM) instead',
  sslpassword: 'node-postgres takes no PKCS#12 identity; use sslcert and sslkey (PEM) instead',
};

function seconds(url: URL, name: string, fallback?: number): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`DATABASE_URL: ${name} must be a whole number of seconds, got "${raw}"`);
  }
  return Number(raw);
}

/**
 * Turns a DATABASE_URL written for Prisma 6's engine into the arguments for
 * `new PrismaPg(...)`, so the URL keeps its meaning on node-postgres:
 *
 * - `sslmode=prefer|require` keep libpq's meaning (encrypt, don't verify the
 *   certificate), which Prisma 6 used; node-postgres alone reads them as
 *   `verify-full`. `sslaccept=strict` asks for verification, as it did.
 * - `schema` goes to the adapter, which qualifies table names, and to the
 *   connection's search_path, which raw SQL uses.
 * - `connection_limit`, the timeouts and connection lifetimes go to the pool.
 *
 * Throws on a parameter node-postgres can't honour, so a bad URL fails at
 * startup and not on the first query.
 */
export function prismaPgArgs(databaseUrl: string): [PoolConfig, AdapterOptions] {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Never echo the URL: it holds the password.
    throw new Error('DATABASE_URL is not a valid URL');
  }

  for (const [name, reason] of Object.entries(UNSUPPORTED_PARAMS)) {
    if (url.searchParams.has(name))
      throw new Error(`DATABASE_URL: ${name} is not supported: ${reason}`);
  }
  if (url.searchParams.has('sslcert') && !url.searchParams.has('sslkey')) {
    throw new Error(
      'DATABASE_URL: sslcert without sslkey. Prisma 6 read sslcert as the server CA; ' +
        'node-postgres reads it as a client certificate. Use sslrootcert for the CA.',
    );
  }

  const pool: PoolConfig = {};
  const adapter: AdapterOptions = {};

  const schema = url.searchParams.get('schema');
  if (schema !== null) {
    if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) {
      throw new Error(`DATABASE_URL: schema "${schema}" must be a plain identifier`);
    }
    adapter.schema = schema;
    const options = url.searchParams.get('options');
    const searchPath = `-c search_path="${schema}"`;
    url.searchParams.set('options', options ? `${options} ${searchPath}` : searchPath);
  }

  const connectionLimit = seconds(url, 'connection_limit');
  if (connectionLimit !== undefined) {
    if (connectionLimit === 0) throw new Error('DATABASE_URL: connection_limit must be at least 1');
    pool.max = connectionLimit;
  }

  // 0 means no limit, in Prisma 6 and in pg-pool.
  const connectTimeout = seconds(url, 'connect_timeout', DEFAULT_CONNECT_TIMEOUT_SECONDS)!;
  const poolTimeout = seconds(url, 'pool_timeout', DEFAULT_POOL_TIMEOUT_SECONDS)!;
  pool.connectionTimeoutMillis =
    connectTimeout === 0 || poolTimeout === 0 ? 0 : Math.max(connectTimeout, poolTimeout) * 1000;

  const socketTimeout = seconds(url, 'socket_timeout');
  if (socketTimeout !== undefined) pool.query_timeout = socketTimeout * 1000;
  const maxLifetime = seconds(url, 'max_connection_lifetime');
  if (maxLifetime !== undefined) pool.maxLifetimeSeconds = maxLifetime;
  const maxIdle = seconds(url, 'max_idle_connection_lifetime');
  if (maxIdle !== undefined) pool.idleTimeoutMillis = maxIdle * 1000;

  const sslaccept = url.searchParams.get('sslaccept');
  if (sslaccept !== null && sslaccept !== 'strict' && sslaccept !== 'accept_invalid_certs') {
    throw new Error(
      `DATABASE_URL: sslaccept must be strict or accept_invalid_certs, got "${sslaccept}"`,
    );
  }
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode === 'prefer' || sslmode === 'require') {
    if (sslaccept === 'strict') url.searchParams.set('sslmode', 'verify-full');
    else if (!url.searchParams.has('uselibpqcompat'))
      url.searchParams.set('uselibpqcompat', 'true');
  }

  for (const name of PRISMA_ONLY_PARAMS) url.searchParams.delete(name);
  pool.connectionString = url.toString();
  return [pool, adapter];
}

/**
 * A Prisma client on DATABASE_URL through node-postgres. Scripts and tests
 * that need their own client call this; the server shares `prisma` from
 * `client.ts`. Scripts import this module, not `client.ts`, so they can check
 * the environment before any client is built.
 */
export function createPrismaClient(): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  return new PrismaClient({ adapter: new PrismaPg(...prismaPgArgs(databaseUrl)) });
}
