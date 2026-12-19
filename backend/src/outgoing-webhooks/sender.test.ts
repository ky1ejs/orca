import { describe, expect, it, vi } from 'vitest';
import {
  DISABLE_AFTER_FAILING_MS,
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  sendDueWebhookDeliveries,
} from './sender.js';
import { setWebhookConfig } from './config.js';
import { deriveSigningSecret, signPayload } from './signing.js';
import type { WebhookTransport } from './transport.js';

const KEY = 'k'.repeat(32);
const NOW = new Date('2026-12-14T10:00:00Z');

function makeWebhook(overrides: Record<string, unknown> = {}) {
  return {
    id: 'w1',
    workspaceId: 'ws1',
    createdById: 'u1',
    url: 'https://example.com/hook',
    secretVersion: 1,
    previousSecretExpiresAt: null,
    disabledAt: null,
    failingSince: null,
    ...overrides,
  };
}

/** A prisma fake holding one claimed delivery (attempts already counted). */
function setup(
  options: { attempts?: number; webhook?: Record<string, unknown>; member?: boolean } = {},
) {
  const delivery = {
    id: 'd1',
    webhookId: 'w1',
    eventType: 'task.changed',
    payload: '{"type":"task.changed"}',
    attempts: options.attempts ?? 1,
  };
  const prisma = {
    outgoingWebhookDelivery: {
      groupBy: vi.fn().mockResolvedValue([{ webhookId: 'w1' }]),
      findMany: vi.fn().mockResolvedValue([{ id: 'd1' }]),
      updateManyAndReturn: vi.fn().mockResolvedValue([delivery]),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    outgoingWebhook: {
      findMany: vi.fn().mockResolvedValue([makeWebhook(options.webhook)]),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workspaceMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(options.member === false ? [] : [{ workspaceId: 'ws1', userId: 'u1' }]),
    },
  };
  return { prisma, delivery };
}

const run = (prisma: unknown, transport: WebhookTransport) =>
  sendDueWebhookDeliveries(prisma as never, {
    signingKey: KEY,
    transport,
    now: () => NOW,
    random: () => 0.5,
  });

describe('sendDueWebhookDeliveries', () => {
  it('claims due deliveries by pushing their next attempt past a lease', async () => {
    const { prisma } = setup();
    await run(prisma, async () => ({ status: 200 }));
    // A few per webhook, from the webhooks with the oldest due deliveries.
    expect(prisma.outgoingWebhookDelivery.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ by: ['webhookId'], take: 25 }),
    );
    expect(prisma.outgoingWebhookDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ webhookId: 'w1', status: 'PENDING' }),
        take: 4,
      }),
    );
    expect(prisma.outgoingWebhookDelivery.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: ['d1'] }, status: 'PENDING', nextAttemptAt: { lte: NOW } },
      data: {
        attempts: { increment: 1 },
        lastAttemptAt: NOW,
        nextAttemptAt: new Date(NOW.getTime() + 2 * 60 * 1000),
      },
    });
  });

  it('sends a signed request and records success', async () => {
    const { prisma, delivery } = setup();
    const transport = vi.fn<WebhookTransport>().mockResolvedValue({ status: 204 });
    expect(await run(prisma, transport)).toEqual({ sent: 1, retrying: 0, failed: 0 });
    const timestamp = NOW.getTime() / 1000;
    expect(transport).toHaveBeenCalledWith({
      url: 'https://example.com/hook',
      body: delivery.payload,
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Orca-Webhooks/1',
        'webhook-id': 'd1',
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signPayload(
          deriveSigningSecret(KEY, 'w1', 1),
          'd1',
          timestamp,
          delivery.payload,
        ),
      },
    });
    expect(prisma.outgoingWebhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { status: 'SUCCEEDED', deliveredAt: NOW, responseStatus: 204, lastError: null },
    });
    expect(prisma.outgoingWebhook.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: { lastSuccessAt: NOW, failingSince: null },
    });
  });

  it('retries a failure after a backoff without marking the webhook failing', async () => {
    const { prisma } = setup({ attempts: 2 });
    expect(await run(prisma, async () => ({ status: 500 }))).toEqual({
      sent: 0,
      retrying: 1,
      failed: 0,
    });
    expect(prisma.outgoingWebhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: {
        nextAttemptAt: new Date(NOW.getTime() + RETRY_DELAYS_MS[1]),
        responseStatus: 500,
        lastError: 'The receiver answered 500',
      },
    });
    expect(prisma.outgoingWebhook.updateMany).not.toHaveBeenCalled();
  });

  it('records a network error and a redirect as failures', async () => {
    const { prisma } = setup();
    await run(prisma, async () => {
      throw new Error('connect ECONNREFUSED');
    });
    expect(prisma.outgoingWebhookDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ responseStatus: null, lastError: 'connect ECONNREFUSED' }),
      }),
    );

    const redirected = setup();
    await run(redirected.prisma, async () => ({ status: 301 }));
    expect(redirected.prisma.outgoingWebhookDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastError: expect.stringContaining("don't follow") }),
      }),
    );
  });

  it('gives up after the last attempt and marks the webhook failing', async () => {
    const { prisma } = setup({ attempts: MAX_ATTEMPTS });
    prisma.outgoingWebhook.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect(await run(prisma, async () => ({ status: 503 }))).toEqual({
      sent: 0,
      retrying: 0,
      failed: 1,
    });
    expect(prisma.outgoingWebhookDelivery.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { status: 'FAILED', responseStatus: 503, lastError: 'The receiver answered 503' },
    });
    expect(prisma.outgoingWebhook.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', failingSince: null },
      data: { failingSince: NOW },
    });
    // The stored webhook hasn't been failing for 3 days, so nothing else is failed.
    expect(prisma.outgoingWebhookDelivery.updateMany).not.toHaveBeenCalled();
  });

  it('disables a webhook whose receiver answers 410', async () => {
    const { prisma } = setup();
    await run(prisma, async () => ({ status: 410 }));
    expect(prisma.outgoingWebhook.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', disabledAt: null },
      data: { disabledAt: expect.any(Date), disabledReason: 'The receiver answered 410 Gone' },
    });
    expect(prisma.outgoingWebhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { webhookId: 'w1', status: 'PENDING' },
      data: { status: 'FAILED', lastError: 'Webhook disabled' },
    });
  });

  it('keeps retrying a webhook that has been failing for 3 days', async () => {
    const { prisma } = setup({
      webhook: { failingSince: new Date(NOW.getTime() - DISABLE_AFTER_FAILING_MS) },
    });
    expect(await run(prisma, async () => ({ status: 500 }))).toEqual({
      sent: 0,
      retrying: 1,
      failed: 0,
    });
    expect(prisma.outgoingWebhook.updateMany).not.toHaveBeenCalled();
  });

  it('disables a webhook when it gives up 3 days after it first gave up', async () => {
    const { prisma } = setup({ attempts: MAX_ATTEMPTS });
    prisma.outgoingWebhook.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    await run(prisma, async () => ({ status: 500 }));
    // The check runs against the stored row, so a success earlier in the round counts.
    expect(prisma.outgoingWebhook.updateMany).toHaveBeenLastCalledWith({
      where: {
        failingSince: { lte: new Date(NOW.getTime() - DISABLE_AFTER_FAILING_MS) },
        id: 'w1',
        disabledAt: null,
      },
      data: { disabledAt: expect.any(Date), disabledReason: 'Deliveries kept failing for 3 days' },
    });
    expect(prisma.outgoingWebhookDelivery.updateMany).toHaveBeenCalledWith({
      where: { webhookId: 'w1', status: 'PENDING' },
      data: { status: 'FAILED', lastError: 'Webhook disabled' },
    });
  });

  it('disables a webhook whose creator left the workspace, without sending', async () => {
    const { prisma } = setup({ member: false });
    const transport = vi.fn<WebhookTransport>();
    expect(await run(prisma, transport)).toEqual({ sent: 0, retrying: 0, failed: 1 });
    expect(transport).not.toHaveBeenCalled();
    expect(prisma.outgoingWebhook.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', disabledAt: null },
      data: {
        disabledAt: expect.any(Date),
        disabledReason: 'Its creator is no longer a member of the workspace',
      },
    });
  });

  it('skips webhooks another round is sending to, and frees its own when it ends', async () => {
    const { prisma } = setup();
    prisma.outgoingWebhookDelivery.groupBy.mockResolvedValue([
      { webhookId: 'w1' },
      { webhookId: 'w2' },
    ]);
    const busyWebhookIds = new Set(['w0']);
    let busyDuringSend: string[] = [];
    await sendDueWebhookDeliveries(prisma as never, {
      signingKey: KEY,
      transport: async () => {
        busyDuringSend = [...busyWebhookIds];
        return { status: 200 };
      },
      now: () => NOW,
      busyWebhookIds,
    });
    expect(prisma.outgoingWebhookDelivery.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ webhookId: { notIn: ['w0'] } }),
      }),
    );
    expect(busyDuringSend.sort()).toEqual(['w0', 'w1', 'w2']);
    expect([...busyWebhookIds]).toEqual(['w0']);
  });

  it('frees a webhook when its own sends finish, before a slow one in the same round', async () => {
    const { prisma, delivery } = setup();
    prisma.outgoingWebhookDelivery.groupBy.mockResolvedValue([
      { webhookId: 'w1' },
      { webhookId: 'w2' },
    ]);
    prisma.outgoingWebhookDelivery.updateManyAndReturn.mockResolvedValue([
      delivery,
      { ...delivery, id: 'd2', webhookId: 'w2' },
    ]);
    prisma.outgoingWebhook.findMany.mockResolvedValue([
      makeWebhook(),
      makeWebhook({ id: 'w2', url: 'https://slow.example.com/hook' }),
    ]);
    const kick = vi.fn();
    setWebhookConfig({ signingKey: KEY, allowPrivateUrls: false }, kick);
    let answerSlow = () => {};
    const busyWebhookIds = new Set<string>();
    const round = sendDueWebhookDeliveries(prisma as never, {
      signingKey: KEY,
      transport: (request) =>
        request.url.includes('slow')
          ? new Promise((resolve) => (answerSlow = () => resolve({ status: 200 })))
          : Promise.resolve({ status: 200 }),
      now: () => NOW,
      busyWebhookIds,
    });
    await vi.waitFor(() => expect([...busyWebhookIds]).toEqual(['w2']));
    expect(kick).toHaveBeenCalledOnce();
    answerSlow();
    expect(await round).toEqual({ sent: 2, retrying: 0, failed: 0 });
    expect(busyWebhookIds.size).toBe(0);
    setWebhookConfig(null);
  });

  it('takes only as many webhooks as there is room for, and says when it has claimed', async () => {
    const { prisma } = setup();
    const onClaimed = vi.fn();
    const busyWebhookIds = new Set(['w8', 'w9']);
    let claimedBeforeSend = false;
    await sendDueWebhookDeliveries(prisma as never, {
      signingKey: KEY,
      transport: async () => {
        claimedBeforeSend = onClaimed.mock.calls.length === 1;
        return { status: 200 };
      },
      now: () => NOW,
      busyWebhookIds,
      maxBusyWebhooks: 5,
      onClaimed,
    });
    expect(prisma.outgoingWebhookDelivery.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ take: 3 }),
    );
    expect(claimedBeforeSend).toBe(true);

    const full = setup();
    await sendDueWebhookDeliveries(full.prisma as never, {
      signingKey: KEY,
      transport: vi.fn(),
      busyWebhookIds: new Set(['w1', 'w2']),
      maxBusyWebhooks: 2,
    });
    expect(full.prisma.outgoingWebhookDelivery.groupBy).not.toHaveBeenCalled();
  });

  it('drops a webhook another round took while it was choosing', async () => {
    const { prisma } = setup();
    const busyWebhookIds = new Set<string>();
    prisma.outgoingWebhookDelivery.groupBy.mockImplementation(async () => {
      busyWebhookIds.add('w1');
      return [{ webhookId: 'w1' }];
    });
    const transport = vi.fn<WebhookTransport>();
    await sendDueWebhookDeliveries(prisma as never, {
      signingKey: KEY,
      transport,
      now: () => NOW,
      busyWebhookIds,
    });
    expect(prisma.outgoingWebhookDelivery.findMany).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    // It belongs to the other round, which removes it.
    expect([...busyWebhookIds]).toEqual(['w1']);
  });

  it('does nothing when another machine claimed everything first', async () => {
    const { prisma } = setup();
    prisma.outgoingWebhookDelivery.updateManyAndReturn.mockResolvedValue([]);
    const transport = vi.fn<WebhookTransport>();
    expect(await run(prisma, transport)).toEqual({ sent: 0, retrying: 0, failed: 0 });
    expect(transport).not.toHaveBeenCalled();
  });
});
