import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { hostOf, isPublicAddress } from './url-policy.js';

interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Sends one delivery and returns the receiver's status. Tests pass a fake. */
export type WebhookTransport = (request: WebhookRequest) => Promise<{ status: number }>;

const SEND_TIMEOUT_MS = 10_000;

/**
 * A lookup that resolves every address of a name and refuses the connection
 * if any is private, so a name can't pass registration and then point inside
 * Fly's network (DNS rebinding).
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, family: options.family }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = addresses as LookupAddress[];
    const blocked = list.find((entry) => !isPublicAddress(entry.address));
    if (blocked || list.length === 0) {
      const refused = Object.assign(
        new Error(`${hostname} resolves to a private or reserved address`),
        { code: 'EWEBHOOKBLOCKED' },
      );
      return callback(refused, '', 0);
    }
    if (options.all) return callback(null, list);
    const [first] = list;
    return callback(null, first.address, first.family);
  });
};

/**
 * Posts with node's http client, one connection per delivery, no redirects
 * and a 10 second limit. With `allowPrivate` (tests and local development
 * only) it skips the address checks.
 */
export function createHttpTransport(options: { allowPrivate: boolean }): WebhookTransport {
  return (request) =>
    new Promise((resolve, reject) => {
      const url = new URL(request.url);
      const host = hostOf(url);
      if (!options.allowPrivate) {
        if (url.protocol !== 'https:') return reject(new Error('The URL must use https'));
        if (isIP(host) && !isPublicAddress(host)) {
          return reject(new Error(`${host} is a private or reserved address`));
        }
      }
      const client = url.protocol === 'https:' ? https : http;
      const req = client.request(url, {
        method: 'POST',
        headers: { ...request.headers, 'content-length': Buffer.byteLength(request.body) },
        agent: false,
        ...(!options.allowPrivate && { lookup: publicOnlyLookup }),
      });
      const timer = setTimeout(
        () => req.destroy(new Error(`No response within ${SEND_TIMEOUT_MS / 1000} seconds`)),
        SEND_TIMEOUT_MS,
      );
      req.on('response', (res) => {
        clearTimeout(timer);
        // Only the status matters, so the body is never read.
        res.destroy();
        resolve({ status: res.statusCode ?? 0 });
      });
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      req.end(request.body);
    });
}
