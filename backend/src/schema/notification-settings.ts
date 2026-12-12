import type {
  MutationResolvers,
  NotificationSettings,
  QueryResolvers,
} from '../__generated__/graphql.js';
import type { ServerContext } from '../context.js';
import { getMailer } from '../notifications/mailer.js';

function toSettings(user: { notifyByEmail: boolean }): NotificationSettings {
  return { notifyByEmail: user.notifyByEmail, emailAvailable: getMailer() !== null };
}

export const notificationSettingsResolvers = {
  Query: {
    notificationSettings: async (_parent, _args, context: ServerContext) =>
      toSettings(
        await context.prisma.user.findUniqueOrThrow({
          where: { id: context.userId },
          select: { notifyByEmail: true },
        }),
      ),
  } satisfies Pick<QueryResolvers, 'notificationSettings'>,
  Mutation: {
    updateNotificationSettings: async (_parent, args, context) =>
      toSettings(
        await context.prisma.user.update({
          where: { id: context.userId },
          data: { notifyByEmail: args.input.notifyByEmail },
          select: { notifyByEmail: true },
        }),
      ),
  } satisfies Pick<MutationResolvers, 'updateNotificationSettings'>,
};
