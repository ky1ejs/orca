import { describe, expect, it, vi } from 'vitest';
import { webhookConfigFromEnv } from './config.js';

const KEY = 'k'.repeat(32);

describe('webhookConfigFromEnv', () => {
  it('is off without a signing key', () => {
    expect(webhookConfigFromEnv({})).toBeNull();
    expect(webhookConfigFromEnv({ WEBHOOK_SIGNING_KEY: '  ' })).toBeNull();
  });

  it('is off, without stopping the server, when the key is short', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(webhookConfigFromEnv({ WEBHOOK_SIGNING_KEY: 'short' })).toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('allows private URLs only outside production', () => {
    const env = { WEBHOOK_SIGNING_KEY: KEY, WEBHOOK_ALLOW_PRIVATE_URLS: 'true' };
    expect(webhookConfigFromEnv(env)).toEqual({ signingKey: KEY, allowPrivateUrls: true });
    expect(webhookConfigFromEnv({ ...env, NODE_ENV: 'production' })).toEqual({
      signingKey: KEY,
      allowPrivateUrls: false,
    });
    expect(webhookConfigFromEnv({ WEBHOOK_SIGNING_KEY: KEY })?.allowPrivateUrls).toBe(false);
  });
});
