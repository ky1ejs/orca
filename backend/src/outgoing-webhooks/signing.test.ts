import { describe, expect, it } from 'vitest';
import { deriveSigningSecret, signatureHeader, signPayload } from './signing.js';

const KEY = 'k'.repeat(32);

describe('signPayload', () => {
  it("matches the Standard Webhooks spec's test vector", () => {
    expect(
      signPayload(
        'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
        'msg_p5jXN8AQM9LWM0D4loKWxJek',
        1614265330,
        '{"test": 2432232314}',
      ),
    ).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });
});

describe('deriveSigningSecret', () => {
  it('gives each webhook and version its own stable secret', () => {
    const secret = deriveSigningSecret(KEY, 'w1', 1);
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(deriveSigningSecret(KEY, 'w1', 1)).toBe(secret);
    expect(deriveSigningSecret(KEY, 'w1', 2)).not.toBe(secret);
    expect(deriveSigningSecret(KEY, 'w2', 1)).not.toBe(secret);
    expect(deriveSigningSecret('j'.repeat(32), 'w1', 1)).not.toBe(secret);
  });
});

describe('signatureHeader', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const sign = (version: number) =>
    signPayload(deriveSigningSecret(KEY, 'w1', version), 'd1', 1, '{}');

  it('signs with the current secret', () => {
    const webhook = { id: 'w1', secretVersion: 1, previousSecretExpiresAt: null };
    expect(signatureHeader(KEY, webhook, 'd1', 1, '{}', now)).toBe(sign(1));
  });

  it('also signs with the previous secret while a rotation lasts', () => {
    const webhook = {
      id: 'w1',
      secretVersion: 2,
      previousSecretExpiresAt: new Date(now.getTime() + 1000),
    };
    expect(signatureHeader(KEY, webhook, 'd1', 1, '{}', now)).toBe(`${sign(2)} ${sign(1)}`);
    expect(
      signatureHeader(KEY, { ...webhook, previousSecretExpiresAt: now }, 'd1', 1, '{}', now),
    ).toBe(sign(2));
  });
});
