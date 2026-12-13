import { accessSync, constants } from 'node:fs';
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
  'channel_binding',
  // The adapter doesn't cache prepared statements (no statementNameGenerator),
  // which is all these two changed, so they are safe to drop.
  'pgbouncer',
  'statement_cache_size',
] as const;

const UNSUPPORTED_PARAMS: Record<string, string> = {
  sslidentity: 'node-postgres takes no PKCS#12 identity; use sslcert and sslkey (PEM) instead',
  sslpassword: 'node-postgres takes no PKCS#12 identity; use sslcert and sslkey (PEM) instead',
};

// Every parameter a DATABASE_URL may carry: the ones Prisma 6 read, plus the
// TLS file parameters, which are checked below. node-postgres reads other
// parameters (statement_timeout, lock_timeout, binary, port...) that Prisma 6
// ignored, so a URL carrying one would quietly change meaning; it is refused.
const ALLOWED_PARAMS = new Set<string>([
  ...PRISMA_ONLY_PARAMS,
  ...Object.keys(UNSUPPORTED_PARAMS),
  'sslmode',
  'sslcert',
  'sslkey',
  'sslrootcert',
  'host',
  'application_name',
  'options',
  // An explicit opt out of the libpq TLS semantics applied below.
  'uselibpqcompat',
]);

const SSL_MODES = ['disable', 'prefer', 'require', 'verify-ca', 'verify-full'];

// Hosts where a URL without sslmode may connect in plaintext: local
// development, CI and the Docker health check all reach Postgres here.
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function wholeNumber(url: URL, name: string, unit: string, fallback?: number): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`DATABASE_URL: ${name} must be a whole number${unit}, got "${raw}"`);
  }
  return Number(raw);
}

const seconds = (url: URL, name: string, fallback?: number) =>
  wholeNumber(url, name, ' of seconds', fallback);

/** The host node-postgres connects to: the `host` parameter wins over the URL's host. */
function effectiveHost(url: URL): string {
  return (
    url.searchParams.get('host') ?? decodeURIComponent(url.hostname).replace(/^\[(.+)\]$/, '$1')
  );
}

function isLocalHost(host: string): boolean {
  // A host starting with / is a Unix socket directory.
  return LOOPBACK_HOSTS.has(host.toLowerCase()) || host.startsWith('/');
}

/**
 * Turns a DATABASE_URL written for Prisma 6's engine into the arguments for
 * `new PrismaPg(...)`. The URL keeps its Prisma 6 meaning, or this throws so
 * the server stops at startup:
 *
 * - `sslmode` must be set unless the host is loopback or a Unix socket.
 *   Prisma 6 used TLS when the server offered it; node-postgres either
 *   always or never uses it, so the URL has to say which.
 * - `sslmode=prefer|require` keep libpq's meaning (encrypt, don't verify the
 *   certificate), which Prisma 6 used; node-postgres alone reads them as
 *   `verify-full`. `sslaccept=strict` asks for verification, as it did.
 *   `verify-ca` and `verify-full`, which Prisma 6 read as `prefer`, now
 *   verify, as they ask.
 * - `channel_binding=prefer` (Prisma 6's default) uses channel binding when
 *   the server offers it. node-postgres can't insist on it, so `require`
 *   (in Neon's URLs by default) uses it when offered and verifies the
 *   certificate instead: `sslmode=prefer|require` become `verify-full`, and
 *   a URL without TLS or with `sslaccept=accept_invalid_certs` is refused.
 * - `schema` goes to the adapter, which qualifies table names, and to the
 *   connection's search_path, which raw SQL uses.
 * - `connection_limit`, the timeouts and connection lifetimes go to the pool.
 *
 * A certificate or TLS problem only shows when a connection opens, so the
 * server also runs `waitForDatabase()` before it listens.
 */
export function prismaPgArgs(databaseUrl: string): [PoolConfig, AdapterOptions] {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Never echo the URL: it holds the password.
    throw new Error('DATABASE_URL is not a valid URL');
  }

  const seen = new Set<string>();
  for (const name of url.searchParams.keys()) {
    if (!ALLOWED_PARAMS.has(name)) {
      throw new Error(
        `DATABASE_URL: ${name} is not supported. Prisma 6 ignored it and node-postgres ` +
          'would apply it, so remove it or set it another way.',
      );
    }
    if (seen.has(name)) throw new Error(`DATABASE_URL: ${name} appears more than once`);
    seen.add(name);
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
  // node-postgres reads these files when a connection opens; check them now.
  for (const name of ['sslrootcert', 'sslcert', 'sslkey']) {
    const path = url.searchParams.get(name);
    if (path === null) continue;
    try {
      accessSync(path, constants.R_OK);
    } catch {
      throw new Error(`DATABASE_URL: ${name} file "${path}" can't be read`);
    }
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

  const connectionLimit = wholeNumber(url, 'connection_limit', '');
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

  // Prisma 6 used channel binding when the server offered it unless the URL
  // said channel_binding=disable.
  const channelBinding = url.searchParams.get('channel_binding') ?? 'prefer';
  if (!['prefer', 'disable', 'require'].includes(channelBinding)) {
    throw new Error(
      `DATABASE_URL: channel_binding must be prefer, disable or require, got "${channelBinding}"`,
    );
  }
  if (channelBinding === 'require') requireVerifiedTls(url);
  pool.enableChannelBinding = channelBinding !== 'disable';

  applyTls(url);

  for (const name of PRISMA_ONLY_PARAMS) url.searchParams.delete(name);
  pool.connectionString = url.toString();
  return [pool, adapter];
}

/**
 * Meets channel_binding=require with a verified certificate. Channel binding
 * stops a man in the middle who presents their own certificate; node-postgres
 * uses it when the server offers it but can't refuse a server that doesn't,
 * so the certificate check does that job instead. sslmode=prefer|require
 * become verify-full; a URL that rules out verification is refused.
 */
function requireVerifiedTls(url: URL): void {
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode === null || sslmode === 'disable') {
    throw new Error(
      'DATABASE_URL: channel_binding=require needs TLS, which ' +
        (sslmode === null ? 'a URL with no sslmode' : 'sslmode=disable') +
        ' turns off. Use sslmode=verify-full.',
    );
  }
  if (url.searchParams.get('sslaccept') === 'accept_invalid_certs') {
    throw new Error(
      'DATABASE_URL: channel_binding=require with sslaccept=accept_invalid_certs is not ' +
        "supported: node-postgres can't insist on channel binding, so it needs to verify the " +
        'certificate instead. Remove sslaccept, or use channel_binding=prefer.',
    );
  }
  if (sslmode === 'prefer' || sslmode === 'require') url.searchParams.set('sslmode', 'verify-full');
}

/** Checks sslmode and sslaccept and rewrites them for node-postgres. */
function applyTls(url: URL): void {
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode === null) {
    if (isLocalHost(effectiveHost(url))) return;
    throw new Error(
      'DATABASE_URL has no sslmode. Prisma 6 used TLS when the server offered it; ' +
        'node-postgres connects in plaintext. Add sslmode=require to encrypt ' +
        '(sslmode=verify-full to also verify the certificate), or sslmode=disable ' +
        'if the connection must not use TLS.',
    );
  }
  if (!SSL_MODES.includes(sslmode)) {
    throw new Error(
      `DATABASE_URL: sslmode must be one of ${SSL_MODES.join(', ')}, got "${sslmode}". ` +
        'Prisma 6 read any other value as prefer.',
    );
  }

  const sslaccept = url.searchParams.get('sslaccept');
  if (sslaccept !== null && sslaccept !== 'strict' && sslaccept !== 'accept_invalid_certs') {
    throw new Error(
      `DATABASE_URL: sslaccept must be strict or accept_invalid_certs, got "${sslaccept}"`,
    );
  }
  const verifies = sslmode === 'verify-ca' || sslmode === 'verify-full';
  if (verifies && sslaccept === 'accept_invalid_certs') {
    throw new Error(
      `DATABASE_URL: sslmode=${sslmode} verifies the certificate, which ` +
        'sslaccept=accept_invalid_certs contradicts. Use sslmode=require to skip verification.',
    );
  }
  if (sslmode === 'verify-ca' && !url.searchParams.has('sslrootcert')) {
    throw new Error(
      'DATABASE_URL: sslmode=verify-ca needs sslrootcert, the CA to check the certificate ' +
        'against. Use sslmode=verify-full for a certificate from a public CA.',
    );
  }
  if ((sslmode === 'prefer' || sslmode === 'require') && sslaccept === 'strict') {
    url.searchParams.set('sslmode', 'verify-full');
    return;
  }
  // libpq semantics: prefer and require encrypt without verifying, verify-ca
  // checks the chain but not the host name.
  if (!url.searchParams.has('uselibpqcompat')) url.searchParams.set('uselibpqcompat', 'true');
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

interface Queryable {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>;
}

// How long the server keeps trying the database before it gives up at
// startup, and how long it waits between tries. Each try can itself take up
// to the pool's connection timeout (10 s by default).
const DATABASE_STARTUP_TIMEOUT_MS = 30_000;
const DATABASE_STARTUP_RETRY_MS = 2_000;

// Driver errors that waiting won't fix, so startup stops at once.
const PERMANENT_ERROR_KINDS = new Set(['TlsConnectionError', 'AuthenticationFailed']);

/** The driver's own message, without Prisma's "Invalid invocation" preamble, and whether a retry could help. */
function describeDatabaseError(err: unknown): { message: string; permanent: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const message = /Message: `(.*)`\s*$/s.exec(raw)?.[1] ?? raw.trim();
  const kind = (err as { meta?: { driverAdapterError?: { cause?: { kind?: unknown } } } })?.meta
    ?.driverAdapterError?.cause?.kind;
  return { message, permanent: typeof kind === 'string' && PERMANENT_ERROR_KINDS.has(kind) };
}

/**
 * Runs `SELECT 1` until it succeeds, retrying for up to 30 s so a database
 * that is briefly unavailable during a deploy doesn't stop the server. With a
 * driver adapter nothing connects until the first query, so without this a
 * TLS, certificate or password problem would only show on the first request;
 * those stop startup at once, without retrying. Throws with the last error.
 */
export async function waitForDatabase(
  client: Queryable,
  {
    timeoutMs = DATABASE_STARTUP_TIMEOUT_MS,
    retryMs = DATABASE_STARTUP_RETRY_MS,
    log = console.warn,
  }: { timeoutMs?: number; retryMs?: number; log?: (message: string) => void } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 1; ; attempt++) {
    try {
      await client.$queryRaw`SELECT 1`;
      return;
    } catch (err) {
      const { message, permanent } = describeDatabaseError(err);
      if (permanent || Date.now() + retryMs >= deadline) {
        throw new Error(
          `Could not query the database (${attempt} ${attempt === 1 ? 'try' : 'tries'}): ${message}. ` +
            "Check DATABASE_URL's host, credentials, sslmode and certificate settings.",
          { cause: err },
        );
      }
      log(`Database not reachable (try ${attempt}): ${message}. Retrying in ${retryMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}
