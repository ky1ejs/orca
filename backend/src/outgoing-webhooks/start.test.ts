import { createPubSub } from 'graphql-yoga';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kickWebhookSender, setWebhookConfig } from './config.js';
import { sendDueWebhookDeliveries, type SenderOptions } from './sender.js';
import { startOutgoingWebhooks } from './start.js';

vi.mock('./sender.js', () => ({
  sendDueWebhookDeliveries: vi.fn(),
  pruneWebhookDeliveries: vi.fn().mockResolvedValue(0),
}));
vi.mock('./events.js', () => ({ listenForWebhookEvents: vi.fn() }));

afterEach(() => setWebhookConfig(null));

describe('startOutgoingWebhooks', () => {
  it('starts the next round once a round has claimed, while its sends still run', async () => {
    const send = vi.mocked(sendDueWebhookDeliveries);
    let claims = 0;
    // Each round claims, then its sends never finish, as with dead receivers.
    // The third round finds nothing left to claim.
    send.mockImplementation(async (_prisma, options: SenderOptions) => {
      claims += 1;
      if (claims > 2) return { sent: 0, retrying: 0, failed: 0 };
      options.onClaimed?.();
      return new Promise(() => {});
    });
    startOutgoingWebhooks({} as never, createPubSub() as never, {
      signingKey: 'k'.repeat(32),
      allowPrivateUrls: false,
    });
    kickWebhookSender();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls[0][1]).toMatchObject({ maxBusyWebhooks: 100 });
    // Nothing more was due, so it stopped there rather than spinning.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(send).toHaveBeenCalledTimes(3);
  });
});
