import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationSettingsResolvers } from './notification-settings.js';
import { setMailer } from '../notifications/mailer.js';

function createMockContext() {
  return {
    prisma: {
      user: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ notifyByEmail: true }),
        update: vi.fn().mockResolvedValue({ notifyByEmail: false }),
      },
    },
    userId: 'user1',
  };
}

describe('notification settings resolvers', () => {
  afterEach(() => setMailer(null));

  it("reads the signed-in user's setting and whether the server can send email", async () => {
    const ctx = createMockContext();
    const query = () =>
      notificationSettingsResolvers.Query.notificationSettings({}, {}, ctx as never);

    expect(await query()).toEqual({ notifyByEmail: true, emailAvailable: false });
    setMailer({ send: vi.fn() });
    expect(await query()).toEqual({ notifyByEmail: true, emailAvailable: true });
    expect(ctx.prisma.user.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'user1' },
      select: { notifyByEmail: true },
    });
  });

  it('updates only the signed-in user', async () => {
    const ctx = createMockContext();

    const result = await notificationSettingsResolvers.Mutation.updateNotificationSettings(
      {} as never,
      { input: { notifyByEmail: false } },
      ctx as never,
    );
    expect(result).toEqual({ notifyByEmail: false, emailAvailable: false });
    expect(ctx.prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user1' },
      data: { notifyByEmail: false },
      select: { notifyByEmail: true },
    });
  });
});
