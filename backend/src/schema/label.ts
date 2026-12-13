import { GraphQLError } from 'graphql';
import type { Prisma } from '../__generated__/prisma/client.js';
import type { QueryResolvers, MutationResolvers } from '../__generated__/graphql.js';
import { requireWorkspaceAccess } from '../auth/workspace.js';
import { invalidInput } from './errors.js';

const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const MAX_LABEL_NAME_LENGTH = 50;
const MAX_LABELS_PER_WORKSPACE = 100;

function validateLabelName(raw: string): string {
  const name = raw.trim();
  if (!name) throw invalidInput('Label name cannot be empty');
  if (name.length > MAX_LABEL_NAME_LENGTH) {
    throw invalidInput(`Label name must be at most ${MAX_LABEL_NAME_LENGTH} characters`);
  }
  return name;
}

function validateLabelColor(color: string): string {
  if (!COLOR_PATTERN.test(color)) {
    throw invalidInput('Color must be a valid hex color (e.g. #FF5733)');
  }
  return color;
}

/** Turns Prisma's unique-name violation into a message the caller can act on. */
function rethrowDuplicateName(e: unknown): never {
  if (e instanceof Error && e.message.includes('Unique constraint failed')) {
    throw invalidInput('A label with this name already exists in this workspace');
  }
  throw e;
}

export const labelResolvers = {
  Query: {
    labels: async (_parent, args, context) => {
      await requireWorkspaceAccess(context.prisma, args.workspaceId, context.userId);
      return context.prisma.label.findMany({
        where: { workspaceId: args.workspaceId },
        orderBy: { name: 'asc' },
      });
    },
  } satisfies Pick<QueryResolvers, 'labels'>,
  Mutation: {
    createLabel: async (_parent, args, context) => {
      await requireWorkspaceAccess(context.prisma, args.input.workspaceId, context.userId);

      const name = validateLabelName(args.input.name);
      const color = validateLabelColor(args.input.color);

      const labelCount = await context.prisma.label.count({
        where: { workspaceId: args.input.workspaceId },
      });
      if (labelCount >= MAX_LABELS_PER_WORKSPACE) {
        throw invalidInput(
          `A workspace can have at most ${MAX_LABELS_PER_WORKSPACE} labels. Delete one first.`,
        );
      }

      try {
        return await context.prisma.label.create({
          data: {
            name,
            color,
            workspaceId: args.input.workspaceId,
          },
        });
      } catch (e: unknown) {
        rethrowDuplicateName(e);
      }
    },
    updateLabel: async (_parent, args, context) => {
      const label = await context.prisma.label.findUnique({ where: { id: args.id } });
      if (!label) {
        throw new GraphQLError('Label not found', { extensions: { code: 'NOT_FOUND' } });
      }

      await requireWorkspaceAccess(context.prisma, label.workspaceId, context.userId);

      const data: Prisma.LabelUncheckedUpdateInput = {};
      // Re-sending the current name (the label manager does when it recolors)
      // must not fail for a label named before the length limit existed.
      if (args.input.name != null && args.input.name.trim() !== label.name) {
        data.name = validateLabelName(args.input.name);
      }
      if (args.input.color != null) {
        data.color = validateLabelColor(args.input.color);
      }

      try {
        return await context.prisma.label.update({ where: { id: args.id }, data });
      } catch (e: unknown) {
        rethrowDuplicateName(e);
      }
    },
    deleteLabel: async (_parent, args, context) => {
      const label = await context.prisma.label.findUnique({ where: { id: args.id } });
      if (!label) {
        throw new GraphQLError('Label not found', { extensions: { code: 'NOT_FOUND' } });
      }

      await requireWorkspaceAccess(context.prisma, label.workspaceId, context.userId);
      await context.prisma.label.delete({ where: { id: args.id } });
      return true;
    },
  } satisfies Pick<MutationResolvers, 'createLabel' | 'updateLabel' | 'deleteLabel'>,
};
