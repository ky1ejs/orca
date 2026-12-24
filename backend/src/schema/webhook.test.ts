import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setWebhookConfig } from '../outgoing-webhooks/config.js';
import { deriveSigningSecret } from '../outgoing-webhooks/signing.js';
import { webhookResolvers } from './webhook.js';

const KEY = 'k'.repeat(32);
const WORKSPACE = { id: 'ws1', deletedAt: null };

function makeWebhook(overrides: Record<string, unknown> = {}) {
  return {
    id: 'w1',
    workspaceId: 'ws1',
    createdById: 'creator',
    url: 'https://example.com/hook',
    events: ['TASK_CHANGED'],
    secretVersion: 1,
    disabledAt: null,
    workspace: WORKSPACE,
    ...overrides,
  };
}

function createMockContext(userId: string, role: 'OWNER' | 'MEMBER' | null = 'MEMBER') {
  return {
    userId,
    prisma: {
      workspace: { findUnique: vi.fn().mockResolvedValue(WORKSPACE) },
      workspaceMembership: { findUnique: vi.fn().mockResolvedValue(role && { role }) },
      outgoingWebhook: {
        findUnique: vi.fn().mockResolvedValue(makeWebhook()),
        findUniqueOrThrow: vi.fn().mockResolvedValue(makeWebhook({ disabledAt: new Date() })),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(({ data }) => Promise.resolve({ id: 'w-new', ...data })),
        update: vi.fn(({ data }) => Promise.resolve(makeWebhook(data))),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      outgoingWebhookDelivery: {
        create: vi.fn(({ data }) => Promise.resolve({ id: 'd1', ...data })),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    },
  };
}

type Ctx = ReturnType<typeof createMockContext>;
const { Query, Mutation, Webhook } = webhookResolvers;
const call = (fn: unknown, args: object, ctx: Ctx) =>
  (fn as (p: unknown, a: object, c: Ctx) => Promise<unknown>)({}, args, ctx);

const createInput = {
  workspaceId: 'ws1',
  url: ' https://example.com/hook ',
  events: ['TASK_CHANGED', 'TASK_CHANGED', 'COMMENT_ADDED'],
  description: ' agent loop ',
};

beforeEach(() => setWebhookConfig({ signingKey: KEY, allowPrivateUrls: false }));
afterEach(() => setWebhookConfig(null));

describe('createWebhook', () => {
  it('creates a webhook for the caller and queues a ping', async () => {
    const ctx = createMockContext('u1');
    await call(Mutation.createWebhook, { input: createInput }, ctx);
    expect(ctx.prisma.outgoingWebhook.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws1',
        createdById: 'u1',
        url: 'https://example.com/hook',
        events: ['TASK_CHANGED', 'COMMENT_ADDED'],
        description: 'agent loop',
      },
    });
    expect(ctx.prisma.outgoingWebhookDelivery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ webhookId: 'w-new', eventType: 'webhook.ping' }),
    });
  });

  it.each([
    [{ url: 'https://10.0.0.1/hook' }, 'private'],
    [{ url: 'http://example.com/hook' }, 'https'],
    [{ events: [] }, 'at least one event'],
    [{ description: 'x'.repeat(201) }, 'longer than 200'],
  ])('refuses %o', async (change, message) => {
    const ctx = createMockContext('u1');
    await expect(
      call(Mutation.createWebhook, { input: { ...createInput, ...change } }, ctx),
    ).rejects.toThrow(message);
    expect(ctx.prisma.outgoingWebhook.create).not.toHaveBeenCalled();
  });

  it('refuses a 26th webhook in a workspace', async () => {
    const ctx = createMockContext('u1');
    ctx.prisma.outgoingWebhook.count.mockResolvedValue(25);
    await expect(call(Mutation.createWebhook, { input: createInput }, ctx)).rejects.toThrow(
      'at most 25',
    );
  });

  it("refuses someone who isn't a member", async () => {
    const ctx = createMockContext('u1', null);
    await expect(call(Mutation.createWebhook, { input: createInput }, ctx)).rejects.toThrow(
      'Workspace not found',
    );
  });

  it('says webhooks are unavailable when the server has no signing key', async () => {
    setWebhookConfig(null);
    const ctx = createMockContext('u1');
    await expect(call(Mutation.createWebhook, { input: createInput }, ctx)).rejects.toMatchObject({
      extensions: { code: 'WEBHOOKS_UNAVAILABLE' },
    });
  });
});

describe('reading webhooks', () => {
  it("lists a member's own webhooks and every webhook for an owner", async () => {
    const member = createMockContext('u1');
    await call(Query.webhooks, { workspaceId: 'ws1' }, member);
    expect(member.prisma.outgoingWebhook.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'ws1', createdById: 'u1' } }),
    );
    const owner = createMockContext('u2', 'OWNER');
    await call(Query.webhooks, { workspaceId: 'ws1' }, owner);
    expect(owner.prisma.outgoingWebhook.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'ws1' } }),
    );
  });

  it('shows a webhook to its creator and a workspace owner only', async () => {
    expect(await call(Query.webhook, { id: 'w1' }, createMockContext('creator'))).toMatchObject({
      id: 'w1',
    });
    expect(await call(Query.webhook, { id: 'w1' }, createMockContext('u2', 'OWNER'))).toMatchObject(
      { id: 'w1' },
    );
    expect(await call(Query.webhook, { id: 'w1' }, createMockContext('u2'))).toBeNull();
    expect(await call(Query.webhook, { id: 'w1' }, createMockContext('creator', null))).toBeNull();
  });

  it('gives the signing secret to the creator only', () => {
    const webhook = makeWebhook();
    const secret = (userId: string) =>
      (Webhook.signingSecret as (p: unknown, a: object, c: object) => string | null)(
        webhook,
        {},
        { userId },
      );
    expect(secret('creator')).toBe(deriveSigningSecret(KEY, 'w1', 1));
    expect(secret('owner')).toBeNull();
  });
});

describe('changing webhooks', () => {
  it('lets only the creator update, rotate or ping', async () => {
    const owner = createMockContext('u2', 'OWNER');
    for (const [fn, args] of [
      [Mutation.updateWebhook, { id: 'w1', input: { events: ['TASK_DELETED'] } }],
      [Mutation.rotateWebhookSecret, { id: 'w1' }],
      [Mutation.pingWebhook, { id: 'w1' }],
    ] as const) {
      await expect(call(fn, args, owner)).rejects.toThrow('Webhook not found');
    }
  });

  it('pings a new URL', async () => {
    const ctx = createMockContext('creator');
    await call(
      Mutation.updateWebhook,
      { id: 'w1', input: { url: 'https://other.example.com/hook' } },
      ctx,
    );
    expect(ctx.prisma.outgoingWebhookDelivery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ eventType: 'webhook.ping' }),
    });
  });

  it('turns a webhook off and fails what it had queued', async () => {
    const ctx = createMockContext('creator');
    await call(Mutation.updateWebhook, { id: 'w1', input: { enabled: false } }, ctx);
    expect(ctx.prisma.outgoingWebhook.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', disabledAt: null },
      data: { disabledAt: expect.any(Date), disabledReason: 'Turned off by its creator' },
    });
    expect(ctx.prisma.outgoingWebhookDelivery.updateMany).toHaveBeenCalled();
  });

  it('turns a disabled webhook back on and clears its failures', async () => {
    const ctx = createMockContext('creator');
    ctx.prisma.outgoingWebhook.findUnique.mockResolvedValue(
      makeWebhook({ disabledAt: new Date(), failingSince: new Date() }),
    );
    await call(Mutation.updateWebhook, { id: 'w1', input: { enabled: true } }, ctx);
    expect(ctx.prisma.outgoingWebhook.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: expect.objectContaining({ disabledAt: null, disabledReason: null, failingSince: null }),
    });
  });

  it('keeps the old secret valid for 24 hours after a rotation', async () => {
    const ctx = createMockContext('creator');
    await call(Mutation.rotateWebhookSecret, { id: 'w1' }, ctx);
    const { data } = ctx.prisma.outgoingWebhook.update.mock.calls[0][0];
    expect(data.secretVersion).toEqual({ increment: 1 });
    expect(data.previousSecretExpiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
  });

  it("won't ping a disabled webhook", async () => {
    const ctx = createMockContext('creator');
    ctx.prisma.outgoingWebhook.findUnique.mockResolvedValue(
      makeWebhook({ disabledAt: new Date() }),
    );
    await expect(call(Mutation.pingWebhook, { id: 'w1' }, ctx)).rejects.toThrow('disabled');
  });

  it('lets the creator or a workspace owner delete', async () => {
    await expect(
      call(Mutation.deleteWebhook, { id: 'w1' }, createMockContext('creator')),
    ).resolves.toBe(true);
    await expect(
      call(Mutation.deleteWebhook, { id: 'w1' }, createMockContext('u2', 'OWNER')),
    ).resolves.toBe(true);
    await expect(
      call(Mutation.deleteWebhook, { id: 'w1' }, createMockContext('u2')),
    ).rejects.toThrow('Webhook not found');
  });
});
