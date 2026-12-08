import type { PrismaClient, User } from '@prisma/client';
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
/** Hard cap on tracked keys; the oldest are dropped past it. */
const MAX_TRACKED_KEYS = 50_000;

interface Window {
  count: number;
  startedAt: number;
}

const failures = new Map<string, Window>();

function accountKey(email: string): string {
  return `account:${email.trim().toLowerCase()}`;
}

function ipKey(ip: string): string {
  return `ip:${ip}`;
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

/** Clears an account's failures after it signs in. The IP's count stays. */
export function recordSignInSuccess(email: string): void {
  failures.delete(accountKey(email));
}

type PasswordSignIn = { user: User } | { blocked: string } | { invalid: true };

/**
 * Checks an email and password under the limits: refuses while blocked,
 * counts a wrong email or password as a failure, and clears the account's
 * count on success. Every password sign-in path goes through this.
 */
export async function signInWithPassword(
  prisma: PrismaClient,
  { email, password, ip }: { email: string; password: string; ip?: string | null },
): Promise<PasswordSignIn> {
  const attempt = { email, ip };
  const blocked = signInBlockedReason(attempt);
  if (blocked) return { blocked };

  const user = email ? await prisma.user.findUnique({ where: { email } }) : null;
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    recordSignInFailure(attempt);
    return { invalid: true };
  }
  recordSignInSuccess(email);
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
