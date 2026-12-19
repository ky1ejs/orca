import { GraphQLError } from 'graphql';
import type { QueryResolvers, MutationResolvers } from '../__generated__/graphql.js';
import { hashPassword } from '../auth/password.js';
import { signJwt } from '../auth/jwt.js';
import {
  recordSignInFailure,
  signInBlockedReason,
  signInWithPassword,
} from '../auth/sign-in-limiter.js';

function rateLimited(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'RATE_LIMITED' } });
}

function generateDefaultSlug(name: string): string {
  let slug = name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);

  if (slug.length < 3) {
    slug = `workspace-${Math.random().toString(36).slice(2, 8)}`;
  }

  return slug;
}

async function ensureUniqueSlug(
  prisma: { workspace: { findUnique: (args: { where: { slug: string } }) => Promise<unknown> } },
  baseSlug: string,
): Promise<string> {
  const existing = await prisma.workspace.findUnique({ where: { slug: baseSlug } });
  if (!existing) return baseSlug;
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${baseSlug.slice(0, 59)}-${suffix}`;
}

export const authResolvers = {
  Query: {
    me: async (_parent, _args, context) => {
      const user = await context.prisma.user.findUnique({
        where: { id: context.userId },
      });
      if (!user) {
        throw new GraphQLError('User not found', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }
      return user;
    },
  } satisfies Pick<QueryResolvers, 'me'>,
  Mutation: {
    login: async (_parent, args, context) => {
      const result = await signInWithPassword(context.prisma, {
        email: args.email,
        password: args.password,
        ip: context.clientIp,
      });
      if ('blocked' in result) throw rateLimited(result.blocked);
      if ('invalid' in result) {
        throw new GraphQLError('Incorrect email or password.', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }
      const { user } = result;
      const token = await signJwt({ sub: user.id, email: user.email });

      // Fetch workspaces via membership
      const memberships = await context.prisma.workspaceMembership.findMany({
        where: { userId: user.id },
        include: { workspace: true },
        orderBy: { createdAt: 'asc' },
      });
      const workspaces = memberships.filter((m) => !m.workspace.deletedAt).map((m) => m.workspace);

      const pendingInvitations = await context.prisma.workspaceInvitation.findMany({
        where: {
          email: user.email,
          expiresAt: { gt: new Date() },
          workspace: { deletedAt: null },
        },
        include: {
          workspace: true,
          invitedBy: true,
        },
      });

      return { token, user, workspaces, pendingInvitations };
    },
    register: async (_parent, args, context) => {
      const { email, name, password, inviteCode } = args.input;

      // Wrong invite codes count against the IP, so the code can't be guessed.
      const attempt = { ip: context.clientIp };
      const blocked = signInBlockedReason(attempt);
      if (blocked) throw rateLimited(blocked);

      if (!process.env.INVITE_CODE || inviteCode !== process.env.INVITE_CODE) {
        recordSignInFailure(attempt);
        throw new GraphQLError('Invalid invite code.', {
          extensions: { code: 'FORBIDDEN' },
        });
      }

      if (password.length < 8) {
        throw new GraphQLError('Password must be at least 8 characters.', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const existing = await context.prisma.user.findUnique({
        where: { email },
      });
      if (existing) {
        throw new GraphQLError('An account with this email already exists.', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const passwordHash = await hashPassword(password);
      const slug = await ensureUniqueSlug(context.prisma, generateDefaultSlug(name));

      const user = await context.prisma.user.create({
        data: {
          email,
          name,
          passwordHash,
        },
      });

      // Create default workspace with OWNER membership
      const workspace = await context.prisma.workspace.create({
        data: {
          name: 'Personal',
          slug,
          createdById: user.id,
          // Its change feed starts here, so no write has to create the head (change-feed/record.ts).
          changeFeedHead: { create: { seq: 0 } },
          memberships: {
            create: {
              userId: user.id,
              role: 'OWNER',
            },
          },
        },
      });

      const token = await signJwt({ sub: user.id, email: user.email });

      // Fetch pending invitations for this email
      const pendingInvitations = await context.prisma.workspaceInvitation.findMany({
        where: {
          email: user.email,
          expiresAt: { gt: new Date() },
          workspace: { deletedAt: null },
        },
        include: {
          workspace: true,
          invitedBy: true,
        },
      });

      return { token, user, workspaces: [workspace], pendingInvitations };
    },
  } satisfies Pick<MutationResolvers, 'login' | 'register'>,
};
