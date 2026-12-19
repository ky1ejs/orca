import { BlockList, isIP } from 'node:net';

/**
 * Which URLs a webhook may call. Orca sends requests from inside Fly's
 * network, so a webhook pointed at a private or internal address could reach
 * services that the internet can't. Registration checks the URL's form and
 * any literal address; the transport checks every address a name resolves to
 * when it connects (docs/decisions/0022-outgoing-webhooks.md).
 */

const MAX_WEBHOOK_URL_LENGTH = 2000;

/** Names that never resolve to a public service, or resolve inside Fly. */
const BLOCKED_NAME_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'flycast',
  'test',
  'invalid',
  'example',
  'arpa',
];

const blockedV4 = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedV4.addSubnet(prefix, bits, 'ipv4');
}

/** Global unicast IPv6 is 2000::/3; these parts of it aren't public hosts. */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [prefix, bits] of [
  ['2001::', 23], // IETF protocol assignments, including Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, which embeds an IPv4 address
  ['3fff::', 20], // documentation
] as const) {
  blockedV6.addSubnet(prefix, bits, 'ipv6');
}

/** Whether an IP address is one a webhook may reach. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  if (family === 6) {
    // IPv4-mapped addresses fall outside 2000::/3, so they are refused here.
    return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  }
  return false;
}

/** Why a URL can't be a webhook's, or null when it can. */
export function webhookUrlProblem(raw: string, options: { allowPrivate: boolean }): string | null {
  if (raw.length > MAX_WEBHOOK_URL_LENGTH) {
    return `The URL is longer than ${MAX_WEBHOOK_URL_LENGTH} characters`;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'The URL is not a valid absolute URL';
  }
  if (url.protocol !== 'https:' && !(options.allowPrivate && url.protocol === 'http:')) {
    return 'The URL must use https';
  }
  if (url.username || url.password) return "The URL can't contain a user name or password";
  if (url.hash) return "The URL can't contain a fragment";
  if (options.allowPrivate) return null;

  const host = hostOf(url);
  if (isIP(host)) {
    return isPublicAddress(host) ? null : 'The URL points at a private or reserved address';
  }
  if (!host.includes('.')) return 'The URL must use a fully qualified host name';
  const blocked = BLOCKED_NAME_SUFFIXES.find(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
  if (blocked) return `The URL's host is on a .${blocked} name, which isn't public`;
  return null;
}

/** The URL's host without IPv6 brackets or a trailing dot, in lower case. */
export function hostOf(url: URL): string {
  return url.hostname
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.$/, '')
    .toLowerCase();
}
