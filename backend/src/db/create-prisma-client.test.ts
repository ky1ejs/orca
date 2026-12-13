import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { prismaPgArgs, waitForDatabase } from './create-prisma-client.js';

const BASE = 'postgresql://user:p%40ss@db.example.com:5432/orca';
const CA_FILE = join(mkdtempSync(join(tmpdir(), 'orca-ca-')), 'ca.pem');
writeFileSync(CA_FILE, 'not a real certificate');

function args(query = '?sslmode=require', base = BASE) {
  const [pool, adapter] = prismaPgArgs(`${base}${query}`);
  const url = new URL(pool.connectionString!);
  return { pool, adapter, url, params: Object.fromEntries(url.searchParams) };
}

const LIBPQ = { uselibpqcompat: 'true' };

describe('prismaPgArgs', () => {
  it('passes a plain URL through with the default timeout and channel binding', () => {
    const { pool, adapter, url, params } = args();
    expect(url.username).toBe('user');
    expect(url.password).toBe('p%40ss');
    expect(url.host).toBe('db.example.com:5432');
    expect(url.pathname).toBe('/orca');
    expect(params).toEqual({ sslmode: 'require', ...LIBPQ });
    expect(pool.max).toBeUndefined();
    expect(pool.connectionTimeoutMillis).toBe(10_000);
    expect(pool.enableChannelBinding).toBe(true);
    expect(adapter).toEqual({});
  });

  describe('sslmode', () => {
    it('refuses a URL with no sslmode for a host that is not loopback', () => {
      expect(() => args('')).toThrow(/no sslmode.*sslmode=require.*sslmode=disable/s);
      expect(() => args('', 'postgresql://u:p@10.0.0.5/orca')).toThrow(/no sslmode/);
      // The host parameter wins over the URL's host in node-postgres.
      expect(() => args('?host=db.example.com', 'postgresql://u:p@localhost/orca')).toThrow(
        /no sslmode/,
      );
    });

    it.each([
      'postgresql://u:p@localhost:5432/orca',
      'postgresql://u:p@LOCALHOST/orca',
      'postgresql://u:p@127.0.0.1:5432/orca',
      'postgresql://u:p@[::1]:5432/orca',
      'postgresql://u:p@localhost/orca?host=/var/run/postgresql',
    ])('allows no sslmode for loopback or a Unix socket: %s', (url) => {
      const [pool] = prismaPgArgs(url);
      expect(new URL(pool.connectionString!).searchParams.has('sslmode')).toBe(false);
    });

    it.each(['prefer', 'require'])('keeps libpq semantics for sslmode=%s', (sslmode) => {
      expect(args(`?sslmode=${sslmode}`).params).toEqual({ sslmode, ...LIBPQ });
    });

    it('leaves sslmode=disable as written', () => {
      expect(args('?sslmode=disable').params).toEqual({ sslmode: 'disable', ...LIBPQ });
    });

    // Prisma 6 read these as prefer and never checked the certificate. They
    // now verify, as they ask; the server's startup query catches a failure.
    it('verifies the certificate and host for sslmode=verify-full', () => {
      expect(args('?sslmode=verify-full').params).toEqual({ sslmode: 'verify-full', ...LIBPQ });
    });

    it('verifies the chain against sslrootcert for sslmode=verify-ca', () => {
      expect(args(`?sslmode=verify-ca&sslrootcert=${CA_FILE}`).params).toEqual({
        sslmode: 'verify-ca',
        sslrootcert: CA_FILE,
        ...LIBPQ,
      });
    });

    it('refuses sslmode=verify-ca without sslrootcert', () => {
      expect(() => args('?sslmode=verify-ca')).toThrow(/verify-ca needs sslrootcert/);
    });

    it.each(['allow', 'no-verify', 'REQUIRE', ''])(
      'refuses sslmode=%s, which Prisma 6 read as prefer',
      (sslmode) => {
        expect(() => args(`?sslmode=${sslmode}`)).toThrow(/sslmode must be one of/);
      },
    );

    it('does not override an explicit uselibpqcompat', () => {
      expect(args('?sslmode=require&uselibpqcompat=false').params).toEqual({
        sslmode: 'require',
        uselibpqcompat: 'false',
      });
    });
  });

  describe('sslaccept and certificates', () => {
    it('verifies the certificate for sslaccept=strict', () => {
      expect(args('?sslmode=require&sslaccept=strict').params).toEqual({ sslmode: 'verify-full' });
    });

    it('drops sslaccept=accept_invalid_certs, which is what libpq semantics do', () => {
      expect(args('?sslmode=require&sslaccept=accept_invalid_certs').params).toEqual({
        sslmode: 'require',
        ...LIBPQ,
      });
    });

    it('refuses sslaccept=accept_invalid_certs with a verifying sslmode', () => {
      expect(() => args('?sslmode=verify-full&sslaccept=accept_invalid_certs')).toThrow(
        /contradicts/,
      );
    });

    it('refuses an unknown sslaccept', () => {
      expect(() => args('?sslmode=require&sslaccept=sometimes')).toThrow(/sslaccept/);
    });

    it('refuses sslcert without sslkey, which Prisma 6 read as the server CA', () => {
      expect(() => args(`?sslmode=require&sslcert=${CA_FILE}`)).toThrow(/sslrootcert/);
    });

    it('refuses a certificate file that cannot be read', () => {
      expect(() => args('?sslmode=require&sslrootcert=/nonexistent.pem')).toThrow(
        /sslrootcert file "\/nonexistent.pem" can't be read/,
      );
    });

    it.each(['sslidentity', 'sslpassword'])('refuses %s', (name) => {
      expect(() => args(`?sslmode=require&${name}=x`)).toThrow(name);
    });
  });

  describe('channel_binding', () => {
    it('uses channel binding when offered for prefer, the default', () => {
      const { pool, params } = args('?sslmode=require&channel_binding=prefer');
      expect(pool.enableChannelBinding).toBe(true);
      expect(params).toEqual({ sslmode: 'require', ...LIBPQ });
    });

    it('turns channel binding off for disable', () => {
      expect(args('?sslmode=require&channel_binding=disable').pool.enableChannelBinding).toBe(
        false,
      );
    });

    // node-postgres can't refuse a server that skips channel binding, so a
    // verified certificate gives the protection against a man in the middle.
    it.each(['prefer', 'require'])(
      'verifies the certificate for require with sslmode=%s, as in Neon URLs',
      (sslmode) => {
        const { pool, params } = args(`?sslmode=${sslmode}&channel_binding=require`);
        expect(pool.enableChannelBinding).toBe(true);
        expect(params).toEqual({ sslmode: 'verify-full', ...LIBPQ });
      },
    );

    it('verifies against sslrootcert for require with sslmode=require and a CA', () => {
      expect(
        args(`?sslmode=require&sslrootcert=${CA_FILE}&channel_binding=require`).params,
      ).toEqual({ sslmode: 'verify-full', sslrootcert: CA_FILE, ...LIBPQ });
    });

    it('verifies the certificate for require with sslaccept=strict', () => {
      expect(args('?sslmode=require&sslaccept=strict&channel_binding=require').params).toEqual({
        sslmode: 'verify-full',
        ...LIBPQ,
      });
    });

    it.each([
      ['verify-full', {}],
      ['verify-ca', { sslrootcert: CA_FILE }],
    ])('keeps sslmode=%s for require', (sslmode, extra) => {
      const query = new URLSearchParams({ sslmode, ...extra, channel_binding: 'require' });
      const { pool, params } = args(`?${query}`);
      expect(pool.enableChannelBinding).toBe(true);
      expect(params).toEqual({ sslmode, ...extra, ...LIBPQ });
    });

    it.each([
      ['?sslmode=disable&channel_binding=require', BASE],
      ['?channel_binding=require', 'postgresql://u:p@localhost/orca'],
    ])('refuses require without TLS: %s', (query, base) => {
      expect(() => args(query, base)).toThrow(/channel_binding=require needs TLS.*verify-full/);
    });

    it('refuses require with sslaccept=accept_invalid_certs', () => {
      expect(() =>
        args('?sslmode=require&sslaccept=accept_invalid_certs&channel_binding=require'),
      ).toThrow(/channel_binding=require with sslaccept=accept_invalid_certs/);
    });

    it('refuses an unknown value', () => {
      expect(() => args('?sslmode=require&channel_binding=always')).toThrow(/channel_binding/);
    });
  });

  describe('schema', () => {
    it('goes to the adapter and to the search_path', () => {
      const { adapter, params } = args('?sslmode=disable&schema=orca_app');
      expect(adapter.schema).toBe('orca_app');
      expect(params.options).toBe('-c search_path="orca_app"');
    });

    it('keeps options already in the URL', () => {
      expect(
        args('?sslmode=disable&schema=app&options=-c%20statement_timeout%3D5000').params.options,
      ).toBe('-c statement_timeout=5000 -c search_path="app"');
    });

    it('refuses a schema that is not a plain identifier', () => {
      expect(() => args('?sslmode=disable&schema=a%20b')).toThrow(/plain identifier/);
    });
  });

  describe('pool', () => {
    it('maps connection_limit to the pool size', () => {
      const { pool, params } = args('?sslmode=disable&connection_limit=3');
      expect(pool.max).toBe(3);
      expect(params).toEqual({ sslmode: 'disable', ...LIBPQ });
    });

    it('refuses connection_limit=0', () => {
      expect(() => args('?sslmode=disable&connection_limit=0')).toThrow(/at least 1/);
    });

    it('refuses a connection_limit that is not a whole number', () => {
      expect(() => args('?sslmode=disable&connection_limit=ten')).toThrow(
        'DATABASE_URL: connection_limit must be a whole number, got "ten"',
      );
    });

    it('waits the longer of connect_timeout and pool_timeout', () => {
      const timeout = (query: string) =>
        args(`?sslmode=disable&${query}`).pool.connectionTimeoutMillis;
      expect(timeout('connect_timeout=20')).toBe(20_000);
      expect(timeout('pool_timeout=30')).toBe(30_000);
      expect(timeout('connect_timeout=2&pool_timeout=3')).toBe(3_000);
    });

    it('waits forever when either timeout is 0', () => {
      expect(args('?sslmode=disable&pool_timeout=0').pool.connectionTimeoutMillis).toBe(0);
      expect(args('?sslmode=disable&connect_timeout=0').pool.connectionTimeoutMillis).toBe(0);
    });

    it('maps the query timeout and connection lifetimes', () => {
      const { pool, params } = args(
        '?sslmode=disable&socket_timeout=7&max_connection_lifetime=60&max_idle_connection_lifetime=300',
      );
      expect(pool.query_timeout).toBe(7_000);
      expect(pool.maxLifetimeSeconds).toBe(60);
      expect(pool.idleTimeoutMillis).toBe(300_000);
      expect(params).toEqual({ sslmode: 'disable', ...LIBPQ });
    });

    it('refuses a timeout that is not a whole number of seconds', () => {
      expect(() => args('?sslmode=disable&pool_timeout=1.5')).toThrow(
        'pool_timeout must be a whole number of seconds',
      );
    });
  });

  it('drops pgbouncer and statement_cache_size, since the adapter caches no prepared statements', () => {
    expect(args('?sslmode=disable&pgbouncer=true&statement_cache_size=0').params).toEqual({
      sslmode: 'disable',
      ...LIBPQ,
    });
  });

  it.each([
    'statement_timeout=1234',
    'idle_in_transaction_session_timeout=500',
    'lock_timeout=100',
    'query_timeout=100',
    'binary=true',
    'port=6543',
  ])('refuses %s, which Prisma 6 ignored and node-postgres would apply', (param) => {
    expect(() => args(`?sslmode=require&${param}`)).toThrow(
      `DATABASE_URL: ${param.split('=')[0]} is not supported`,
    );
  });

  it('refuses a parameter given twice', () => {
    expect(() => args('?sslmode=require&sslmode=disable')).toThrow(
      'DATABASE_URL: sslmode appears more than once',
    );
  });

  it('keeps parameters both Prisma 6 and node-postgres read', () => {
    expect(args('?application_name=orca&sslmode=disable').params).toEqual({
      application_name: 'orca',
      sslmode: 'disable',
      ...LIBPQ,
    });
  });

  it('does not echo an invalid URL, which may hold a password', () => {
    expect(() => prismaPgArgs('not a url with secret')).toThrow('DATABASE_URL is not a valid URL');
  });
});

describe('waitForDatabase', () => {
  // Shaped like the PrismaClientKnownRequestError a driver adapter throws.
  function driverError(kind: string, message: string) {
    return Object.assign(
      new Error(
        `\nInvalid \`prisma.$queryRaw()\` invocation:\n\n\nRaw query failed. Code: \`N/A\`. Message: \`${message}\``,
      ),
      { code: 'P2010', meta: { driverAdapterError: { cause: { kind } } } },
    );
  }

  function client(
    failures: number,
    error = driverError('DatabaseNotReachable', "Can't reach database server"),
  ) {
    const $queryRaw = vi.fn(async () => {
      if ($queryRaw.mock.calls.length <= failures) throw error;
      return [{ '?column?': 1 }];
    });
    return { $queryRaw };
  }

  it('returns once a query succeeds, logging each failed try', async () => {
    const db = client(2);
    const log = vi.fn();
    await waitForDatabase(db, { timeoutMs: 1_000, retryMs: 1, log });
    expect(db.$queryRaw).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0]![0]).toBe(
      "Database not reachable (try 1): Can't reach database server. Retrying in 1 ms",
    );
  });

  it('throws the last error once the time is up', async () => {
    const db = client(Infinity);
    await expect(
      waitForDatabase(db, { timeoutMs: 50, retryMs: 10, log: () => {} }),
    ).rejects.toThrow(
      /Could not query the database \(\d+ tries\): Can't reach database server\. Check/,
    );
    expect(db.$queryRaw.mock.calls.length).toBeGreaterThan(1);
  });

  it.each([
    ['TlsConnectionError', 'Error opening a TLS connection: self signed certificate'],
    ['AuthenticationFailed', 'password authentication failed for user "orca"'],
  ])('stops at once on %s, which waiting will not fix', async (kind, message) => {
    const db = client(Infinity, driverError(kind, message));
    await expect(
      waitForDatabase(db, { timeoutMs: 60_000, retryMs: 10_000, log: () => {} }),
    ).rejects.toThrow(`Could not query the database (1 try): ${message}.`);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
