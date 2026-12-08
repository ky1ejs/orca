import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_FAILURES_PER_ACCOUNT,
  MAX_FAILURES_PER_IP,
  clientIpFromRequest,
  recordSignInFailure,
  recordSignInSuccess,
  resetSignInLimits,
  signInBlockedReason,
} from './sign-in-limiter.js';

afterEach(resetSignInLimits);

const START = 1_000_000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

function fail(times: number, attempt: { email?: string; ip?: string }, now = START) {
  for (let i = 0; i < times; i++) recordSignInFailure(attempt, now);
}

describe('sign-in limiter', () => {
  it('blocks an account after too many failures, whatever the IP or case', () => {
    fail(MAX_FAILURES_PER_ACCOUNT - 1, { email: 'kyle@example.com', ip: '1.1.1.1' });
    expect(signInBlockedReason({ email: 'kyle@example.com' }, START)).toBeNull();

    fail(1, { email: 'Kyle@Example.com ', ip: '2.2.2.2' });
    expect(signInBlockedReason({ email: 'kyle@example.com', ip: '3.3.3.3' }, START)).toBe(
      'Too many failed sign-in attempts. Try again in 15 minutes.',
    );
    expect(signInBlockedReason({ email: 'someone@example.com' }, START)).toBeNull();
  });

  it('blocks an IP after too many failures across accounts', () => {
    for (let i = 0; i < MAX_FAILURES_PER_IP; i++) {
      recordSignInFailure({ email: `user-${i}@example.com`, ip: '9.9.9.9' }, START);
    }
    expect(signInBlockedReason({ email: 'new@example.com', ip: '9.9.9.9' }, START)).not.toBeNull();
    expect(signInBlockedReason({ email: 'new@example.com', ip: '8.8.8.8' }, START)).toBeNull();
  });

  it('lets attempts through again once the window passes', () => {
    fail(MAX_FAILURES_PER_ACCOUNT, { email: 'kyle@example.com' });
    expect(
      signInBlockedReason({ email: 'kyle@example.com' }, START + FIFTEEN_MINUTES_MS - 60_000),
    ).toBe('Too many failed sign-in attempts. Try again in 1 minute.');
    expect(
      signInBlockedReason({ email: 'kyle@example.com' }, START + FIFTEEN_MINUTES_MS),
    ).toBeNull();
  });

  it("clears the account's failures on success, but not the IP's", () => {
    fail(MAX_FAILURES_PER_ACCOUNT - 1, { email: 'kyle@example.com', ip: '1.1.1.1' });
    recordSignInSuccess('kyle@example.com');
    fail(MAX_FAILURES_PER_ACCOUNT - 1, { email: 'kyle@example.com' });
    expect(signInBlockedReason({ email: 'kyle@example.com' }, START)).toBeNull();

    fail(MAX_FAILURES_PER_IP - (MAX_FAILURES_PER_ACCOUNT - 1), { ip: '1.1.1.1' });
    expect(signInBlockedReason({ ip: '1.1.1.1' }, START)).not.toBeNull();
  });

  it("reads the client IP from Fly's header only", () => {
    const behindFly = new Request('http://localhost/graphql', {
      headers: { 'fly-client-ip': '203.0.113.7', 'x-forwarded-for': '10.0.0.1' },
    });
    expect(clientIpFromRequest(behindFly)).toBe('203.0.113.7');
    expect(clientIpFromRequest(new Request('http://localhost/graphql'))).toBeNull();
  });
});
