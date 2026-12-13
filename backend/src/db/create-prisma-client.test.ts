import { describe, expect, it } from 'vitest';
import { prismaPgArgs } from './create-prisma-client.js';

const BASE = 'postgresql://user:p%40ss@db.example.com:5432/orca';

function args(query = '') {
  const [pool, adapter] = prismaPgArgs(`${BASE}${query}`);
  const url = new URL(pool.connectionString!);
  return { pool, adapter, url, params: Object.fromEntries(url.searchParams) };
}

describe('prismaPgArgs', () => {
  it('passes a plain URL through with the default timeout', () => {
    const { pool, adapter, url, params } = args();
    expect(url.username).toBe('user');
    expect(url.password).toBe('p%40ss');
    expect(url.host).toBe('db.example.com:5432');
    expect(url.pathname).toBe('/orca');
    expect(params).toEqual({});
    expect(pool.max).toBeUndefined();
    expect(pool.connectionTimeoutMillis).toBe(10_000);
    expect(adapter).toEqual({});
  });

  describe('TLS', () => {
    it.each(['prefer', 'require'])('keeps libpq semantics for sslmode=%s', (sslmode) => {
      expect(args(`?sslmode=${sslmode}`).params).toEqual({ sslmode, uselibpqcompat: 'true' });
    });

    it('leaves sslmode=disable and verify-full as written', () => {
      expect(args('?sslmode=disable').params.sslmode).toBe('disable');
      expect(args('?sslmode=verify-full').params.sslmode).toBe('verify-full');
    });

    it('does not override an explicit uselibpqcompat', () => {
      expect(args('?sslmode=require&uselibpqcompat=false').params).toEqual({
        sslmode: 'require',
        uselibpqcompat: 'false',
      });
    });

    it('verifies the certificate for sslaccept=strict', () => {
      expect(args('?sslmode=require&sslaccept=strict').params).toEqual({ sslmode: 'verify-full' });
    });

    it('drops sslaccept=accept_invalid_certs, which is what libpq semantics do', () => {
      expect(args('?sslmode=require&sslaccept=accept_invalid_certs').params).toEqual({
        sslmode: 'require',
        uselibpqcompat: 'true',
      });
    });

    it('refuses an unknown sslaccept', () => {
      expect(() => args('?sslaccept=sometimes')).toThrow(/sslaccept/);
    });

    it('refuses sslcert without sslkey, which Prisma 6 read as the server CA', () => {
      expect(() => args('?sslmode=require&sslcert=/ca.pem')).toThrow(/sslrootcert/);
    });

    it.each(['sslidentity', 'sslpassword'])('refuses %s', (name) => {
      expect(() => args(`?${name}=x`)).toThrow(name);
    });
  });

  describe('schema', () => {
    it('goes to the adapter and to the search_path', () => {
      const { adapter, params } = args('?schema=orca_app');
      expect(adapter.schema).toBe('orca_app');
      expect(params).toEqual({ options: '-c search_path="orca_app"' });
    });

    it('keeps options already in the URL', () => {
      expect(args('?schema=app&options=-c%20statement_timeout%3D5000').params.options).toBe(
        '-c statement_timeout=5000 -c search_path="app"',
      );
    });

    it('refuses a schema that is not a plain identifier', () => {
      expect(() => args('?schema=a%20b')).toThrow(/plain identifier/);
    });
  });

  describe('pool', () => {
    it('maps connection_limit to the pool size', () => {
      const { pool, params } = args('?connection_limit=3');
      expect(pool.max).toBe(3);
      expect(params).toEqual({});
    });

    it('refuses connection_limit=0', () => {
      expect(() => args('?connection_limit=0')).toThrow(/at least 1/);
    });

    it('waits the longer of connect_timeout and pool_timeout', () => {
      expect(args('?connect_timeout=20').pool.connectionTimeoutMillis).toBe(20_000);
      expect(args('?pool_timeout=30').pool.connectionTimeoutMillis).toBe(30_000);
      expect(args('?connect_timeout=2&pool_timeout=3').pool.connectionTimeoutMillis).toBe(3_000);
    });

    it('waits forever when either timeout is 0', () => {
      expect(args('?pool_timeout=0').pool.connectionTimeoutMillis).toBe(0);
      expect(args('?connect_timeout=0').pool.connectionTimeoutMillis).toBe(0);
    });

    it('maps the query timeout and connection lifetimes', () => {
      const { pool, params } = args(
        '?socket_timeout=7&max_connection_lifetime=60&max_idle_connection_lifetime=300',
      );
      expect(pool.query_timeout).toBe(7_000);
      expect(pool.maxLifetimeSeconds).toBe(60);
      expect(pool.idleTimeoutMillis).toBe(300_000);
      expect(params).toEqual({});
    });

    it('refuses a timeout that is not a whole number of seconds', () => {
      expect(() => args('?pool_timeout=1.5')).toThrow(/pool_timeout/);
    });
  });

  it('drops pgbouncer and statement_cache_size, since the adapter caches no prepared statements', () => {
    expect(args('?pgbouncer=true&statement_cache_size=0').params).toEqual({});
  });

  it('keeps parameters node-postgres reads', () => {
    expect(args('?application_name=orca&sslmode=disable').params).toEqual({
      application_name: 'orca',
      sslmode: 'disable',
    });
  });

  it('does not echo an invalid URL, which may hold a password', () => {
    expect(() => prismaPgArgs('not a url with secret')).toThrow('DATABASE_URL is not a valid URL');
  });
});
