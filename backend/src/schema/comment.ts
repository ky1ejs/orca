import type { Comment, Prisma } from '../__generated__/prisma/client.js';
import type {
  CommentResolvers,
  DecisionResolvers,
  MutationResolvers,
  ProjectResolvers,
  TaskResolvers,
} from '../__generated__/graphql.js';
import type { ServerContext } from '../context.js';
import { requireProjectAccess, requireTaskAccess } from '../auth/workspace.js';
import { invalidInput } from './errors.js';
import { requireDecisionAccess } from './decision.js';

/**
 * Comments are append-only notes on a task, project or decision: an agent's
 * log line, or a note between a decision's asker and its decider. They can't
 * be edited or deleted, and adding one doesn't change the subject's updatedAt
 * (docs/decisions/0016-comments.md).
 */

const MAX_BODY_LENGTH = 20_000;
const MAX_AUTHOR_LABEL_LENGTH = 100;
const MAX_LIST_SIZE = 200;

/** One subject's comments, newest first, as the `comments` fields return them. */
function listComments(
  context: ServerContext,
  subject: Pick<Prisma.CommentWhereInput, 'taskId' | 'projectId' | 'decisionId'>,
  args: { first?: number | null; since?: Date | null },
): Promise<Comment[]> {
  return context.prisma.comment.findMany({
    where: { ...subject, ...(args.since && { createdAt: { gt: args.since } }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: Math.min(Math.max(args.first ?? 50, 1), MAX_LIST_SIZE),
  });
}

export const commentResolvers = {
  Mutation: {
    addComment: async (_parent, { input }, context) => {
      const subjects = [input.taskId, input.projectId, input.decisionId].filter((id) => id != null);
      if (subjects.length !== 1) {
        throw invalidInput('Give exactly one of taskId, projectId and decisionId');
      }
      const body = input.body.trim();
      if (!body) throw invalidInput("A comment can't be empty");
      if (body.length > MAX_BODY_LENGTH) {
        throw invalidInput(`A comment is longer than ${MAX_BODY_LENGTH} characters`);
      }
      const authorLabel = input.authorLabel?.trim() || null;
      if (authorLabel && authorLabel.length > MAX_AUTHOR_LABEL_LENGTH) {
        throw invalidInput(`authorLabel is longer than ${MAX_AUTHOR_LABEL_LENGTH} characters`);
      }

      const data = { body, authorLabel, authorId: context.userId };
      if (input.taskId) {
        const { task } = await requireTaskAccess(context.prisma, input.taskId, context.userId);
        const comment = await context.prisma.comment.create({
          data: { ...data, workspaceId: task.workspaceId, taskId: task.id },
        });
        context.pubsub.publish('taskChanged', task);
        context.pubsub.publish('commentAdded', comment);
        return comment;
      }
      if (input.projectId) {
        const { project } = await requireProjectAccess(
          context.prisma,
          input.projectId,
          context.userId,
        );
        const comment = await context.prisma.comment.create({
          data: { ...data, workspaceId: project.workspaceId, projectId: project.id },
        });
        context.pubsub.publish('projectChanged', project);
        context.pubsub.publish('commentAdded', comment);
        return comment;
      }
      const { decision } = await requireDecisionAccess(
        context.prisma,
        input.decisionId ?? '',
        context.userId,
      );
      const comment = await context.prisma.comment.create({
        data: { ...data, workspaceId: decision.workspaceId, decisionId: decision.id },
      });
      context.pubsub.publish('decisionChanged', decision);
      context.pubsub.publish('commentAdded', comment);
      return comment;
    },
  } satisfies Pick<MutationResolvers, 'addComment'>,
  Comment: {
    author: (parent, _args, context) =>
      parent.authorId ? context.loaders.userById.load(parent.authorId) : null,
  } satisfies CommentResolvers,
  Task: {
    comments: (parent, args, context) => listComments(context, { taskId: parent.id }, args),
  } satisfies Pick<TaskResolvers, 'comments'>,
  Project: {
    comments: (parent, args, context) => listComments(context, { projectId: parent.id }, args),
  } satisfies Pick<ProjectResolvers, 'comments'>,
  Decision: {
    comments: (parent, args, context) => listComments(context, { decisionId: parent.id }, args),
  } satisfies Pick<DecisionResolvers, 'comments'>,
};
