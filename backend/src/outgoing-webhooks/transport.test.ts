import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHttpTransport } from './transport.js';

let server: Server;
let port: number;
let last: { headers: IncomingHttpHeaders; body: string } | null = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      last = { headers: req.headers, body };
      if (req.url === '/redirect') res.writeHead(302, { location: '/hook' }).end();
      else res.writeHead(202).end('x'.repeat(100_000));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as { port: number }).port;
});

afterAll(() => {
  server.close();
});

const request = (url: string) => ({
  url,
  body: '{"a":1}',
  headers: { 'content-type': 'application/json', 'webhook-id': 'd1' },
});

describe('createHttpTransport', () => {
  it('posts the body and headers and returns the status', async () => {
    const send = createHttpTransport({ allowPrivate: true });
    expect(await send(request(`http://127.0.0.1:${port}/hook`))).toEqual({ status: 202 });
    expect(last?.body).toBe('{"a":1}');
    expect(last?.headers['webhook-id']).toBe('d1');
    expect(last?.headers['content-length']).toBe('7');
  });

  it("doesn't follow redirects", async () => {
    const send = createHttpTransport({ allowPrivate: true });
    expect(await send(request(`http://127.0.0.1:${port}/redirect`))).toEqual({ status: 302 });
  });

  it('refuses http and private addresses', async () => {
    const send = createHttpTransport({ allowPrivate: false });
    await expect(send(request(`http://127.0.0.1:${port}/hook`))).rejects.toThrow('https');
    await expect(send(request(`https://127.0.0.1:${port}/hook`))).rejects.toThrow('private');
    await expect(send(request(`https://[::1]:${port}/hook`))).rejects.toThrow('private');
  });

  it('refuses a name that resolves to a private address when it connects', async () => {
    const send = createHttpTransport({ allowPrivate: false });
    await expect(send(request(`https://localhost:${port}/hook`))).rejects.toThrow(
      'resolves to a private or reserved address',
    );
  });
});
