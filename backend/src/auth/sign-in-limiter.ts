import type { PrismaClient, User } from '../__generated__/prisma/client.js';
import { verifyPassword } from './password.js';

/**
 * Limits failed sign-in attempts, so a password or invite code can't be
 * guessed by trying many. Counts only failures: a successful sign-in clears
 * the account's count. Like the API's intake limits, the counts live in
 * this process, so each machine keeps its own and a restart clears them.
 */

/** Failed attempts allowed per account (email) in a window. */
export const MAX_FAILURES_PER_ACCOUNT = 10;
/** Failed attempts allowed per client IP in a window, across all accounts. */
export const MAX_FAILURES_PER_IP = 30;
const WINDOW_MS = 15 * 60 * 1000;
/** Above this many tracked keys, expired ones are swept before adding more. */
const SWEEP_THRESHOLD = 1000;
/**
 * Hard cap on tracked keys; the oldest are dropped past it. Reaching it takes
 * failures from over 3,000 separate IPs (or IPv6 /64s) inside one window.
 */
const MAX_TRACKED_KEYS = 100_000;

interface Window {
  count: number;
  startedAt: number;
}

const failures = new Map<string, Window>();

function accountKey(email: string): string {
  return `account:${email.trim().toLowerCase()}`;
}

/**
 * IPv4 addresses count one by one. IPv6 counts per /64, since one client
 * usually holds a whole /64 and could otherwise rotate through it.
 */
function ipKey(ip: string): string {
  const address = ip.trim().toLowerCase().split('%')[0];
  if (!address.includes(':')) return `ip:${address}`;
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return `ip:${mapped[1]}`;
  const [head, tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? headGroups
      : [
          ...headGroups,
          ...Array<string>(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill('0'),
          ...tailGroups,
        ];
  const prefix = groups.slice(0, 4).map((group) => (parseInt(group, 16) || 0).toString(16));
  return `ip:${prefix.join(':')}::/64`;
}

function isExpired(window: Window, now: number): boolean {
  return now - window.startedAt >= WINDOW_MS;
}

function activeWindow(key: string, now: number): Window | undefined {
  const window = failures.get(key);
  if (window && isExpired(window, now)) {
    failures.delete(key);
    return undefined;
  }
  return window;
}

/**
 * A window is only ever inserted when it starts (an expired one is deleted
 * first), so the map stays in startedAt order: stop at the first live one.
 */
function sweep(now: number): void {
  if (failures.size < SWEEP_THRESHOLD) return;
  for (const [key, window] of failures) {
    if (!isExpired(window, now) && failures.size < MAX_TRACKED_KEYS) break;
    failures.delete(key);
  }
}

function minutesLeft(window: Window, now: number): number {
  return Math.max(1, Math.ceil((WINDOW_MS - (now - window.startedAt)) / 60_000));
}

interface SignInAttempt {
  /** The email tried, when the attempt names an account. */
  email?: string;
  /** The client's IP, when known. */
  ip?: string | null;
}

function limitsFor({ email, ip }: SignInAttempt): [key: string, max: number][] {
  const limits: [string, number][] = [];
  if (email) limits.push([accountKey(email), MAX_FAILURES_PER_ACCOUNT]);
  if (ip) limits.push([ipKey(ip), MAX_FAILURES_PER_IP]);
  return limits;
}

/**
 * Says why the next attempt must wait, or null when it may go ahead. Call
 * before checking the password, so a blocked attempt costs no hashing.
 */
export function signInBlockedReason(
  attempt: SignInAttempt,
  now: number = Date.now(),
): string | null {
  for (const [key, max] of limitsFor(attempt)) {
    const window = activeWindow(key, now);
    if (window && window.count >= max) {
      const minutes = minutesLeft(window, now);
      return `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
    }
  }
  return null;
}

/** Counts a failed attempt against its account and IP. */
export function recordSignInFailure(attempt: SignInAttempt, now: number = Date.now()): void {
  sweep(now);
  for (const [key] of limitsFor(attempt)) {
    const window = activeWindow(key, now);
    if (window) window.count += 1;
    else failures.set(key, { count: 1, startedAt: now });
  }
}

/**
 * After a sign-in succeeds: clears the account's failures, and takes back
 * the IP's count for this attempt, which `signInWithPassword` counted before
 * checking. The IP's earlier failures stay.
 */
export function recordSignInSuccess({ email, ip }: SignInAttempt, now: number = Date.now()): void {
  if (email) failures.delete(accountKey(email));
  const window = ip ? activeWindow(ipKey(ip), now) : undefined;
  if (window && window.count > 0) window.count -= 1;
}

type PasswordSignIn = { user: User } | { blocked: string } | { invalid: true };

/**
 * Checks an email and password under the limits: refuses while blocked,
 * counts a wrong email or password as a failure, and clears the account's
 * count on success. Every password sign-in path goes through this.
 *
 * The attempt is counted as a failure before the password check and taken
 * back on success. Counting after the await would let many concurrent
 * requests all pass the block check before any of them is counted.
 */
export async function signInWithPassword(
  prisma: PrismaClient,
  { email, password, ip }: { email: string; password: string; ip?: string | null },
): Promise<PasswordSignIn> {
  const attempt = { email, ip };
  const blocked = signInBlockedReason(attempt);
  if (blocked) return { blocked };
  recordSignInFailure(attempt);

  const user = email ? await prisma.user.findUnique({ where: { email } }) : null;
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return { invalid: true };
  }
  recordSignInSuccess(attempt);
  return { user };
}

/**
 * The client's IP. Fly's proxy sets Fly-Client-IP on every request, replacing
 * any value the client sent. Elsewhere (local dev) there is none, and only
 * the per-account limit applies.
 */
export function clientIpFromRequest(request: Request): string | null {
  return request.headers.get('fly-client-ip');
}

/** For tests. */
export function resetSignInLimits(): void {
  failures.clear();
}
