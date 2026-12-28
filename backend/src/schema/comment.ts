import { staged } from '../attachments/signed.js';
import { onlyImages, withKind } from './task-attachment.js';
import { lockForUpdate } from './guarded-update.js';
import { guardTaskUpload } from '../attachments/upload.js';
import type { Comment, Prisma } from '../__generated__/prisma/client.js';
import type {
  CommentResolvers,
  DecisionResolvers,
  MutationResolvers,
  ProjectResolvers,
  TaskResolvers,
} from '../__generated__/graphql.js';
import { writeChanges, type EmitChange } from '../changes.js';
import type { ServerContext } from '../context.js';
import { requireProjectAccess, requireTaskAccess } from '../auth/workspace.js';
import { invalidInput } from './errors.js';
import { requireDecisionAccess } from './decision.js';
import { unsafeTextCharacter } from '../utils/safe-text.js';

/**
 * Comments are append-only notes on a task, project or decision: an agent's
 * log line, or a note between a decision's asker and its decider. They can't
 * be edited or deleted, and adding one doesn't change the subject's updatedAt
 * (docs/decisions/0016-comments.md).
 */

const MAX_BODY_LENGTH = 20_000;
const MAX_AUTHOR_LABEL_LENGTH = 100;
const MAX_HEADLINE_LENGTH = 120;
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

/** The task, project or decision a comment is added to, checked for access. */
async function commentSubject(
  context: ServerContext,
  input: { taskId?: string | null; projectId?: string | null; decisionId?: string | null },
): Promise<{
  where: Pick<
    Prisma.CommentUncheckedCreateInput,
    'workspaceId' | 'taskId' | 'projectId' | 'decisionId'
  >;
  externalUserRef?: string | null;
  changed: (tx: Prisma.TransactionClient, emit: EmitChange) => Promise<void>;
}> {
  if (input.taskId) {
    const { task } = await requireTaskAccess(context.prisma, input.taskId, context.userId);
    return {
      where: { workspaceId: task.workspaceId, taskId: task.id },
      externalUserRef: task.externalUserRef,
      changed: async (tx, emit) => {
        await lockForUpdate(tx, 'Task', task.id);
        emit('taskChanged', await tx.task.findUniqueOrThrow({ where: { id: task.id } }));
      },
    };
  }
  if (input.projectId) {
    const { project } = await requireProjectAccess(context.prisma, input.projectId, context.userId);
    return {
      where: { workspaceId: project.workspaceId, projectId: project.id },
      changed: async (tx, emit) => {
        await lockForUpdate(tx, 'Project', project.id);
        emit('projectChanged', await tx.project.findUniqueOrThrow({ where: { id: project.id } }));
      },
    };
  }
  const { decision } = await requireDecisionAccess(
    context.prisma,
    input.decisionId ?? '',
    context.userId,
  );
  return {
    where: { workspaceId: decision.workspaceId, decisionId: decision.id },
    changed: async (tx, emit) => {
      await lockForUpdate(tx, 'Decision', decision.id);
      emit('decisionChanged', await tx.decision.findUniqueOrThrow({ where: { id: decision.id } }));
    },
  };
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
      const headline = input.headline?.trim() || null;
      if (headline) {
        if (Array.from(headline).length > MAX_HEADLINE_LENGTH) {
          throw invalidInput(`headline is longer than ${MAX_HEADLINE_LENGTH} characters`);
        }
        if (/[\r\n\u2028\u2029]/.test(headline)) {
          throw invalidInput('headline must be one line');
        }
        const unsafe = unsafeTextCharacter(headline);
        if (unsafe) {
          throw invalidInput(
            `headline contains unsafe character U+${unsafe.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`,
          );
        }
      }

      const subject = await commentSubject(context, input);
      return staged(
        context,
        subject.where.workspaceId,
        input.taskId ? 'TASK_COMMENT' : input.projectId ? 'PROJECT_COMMENT' : 'DECISION_COMMENT',
        subject.where.taskId ?? subject.where.projectId ?? subject.where.decisionId!,
        input.uploadIds,
        (images, consume) =>
          writeChanges(context, async (tx, emit) => {
            if (images.length)
              await guardTaskUpload(tx, subject.where.workspaceId, subject.externalUserRef);
            // Lock before inserting the comment (which takes a foreign-key lock).
            // A subject read before staging files may already be stale.
            await subject.changed(tx, emit);
            await consume(tx);
            const comment = await tx.comment.create({
              data: {
                body,
                headline,
                authorLabel,
                authorId: context.userId,
                ...subject.where,
                ...(images.length && { images: { create: images } }),
              },
            });
            emit('commentAdded', comment);
            return comment;
          }),
        async (attachmentIds) => {
          const comment = await context.prisma.comment.findFirst({
            where: {
              ...subject.where,
              authorId: context.userId,
              body,
              headline,
              authorLabel,
              images: { every: { id: { in: attachmentIds } } },
              AND: attachmentIds.map((id) => ({ images: { some: { id } } })),
            },
          });
          if (!comment) throw invalidInput('Uploads already used for a different comment');
          return comment;
        },
      );
    },
  } satisfies Pick<MutationResolvers, 'addComment'>,
  Comment: {
    images: async (parent, _, context) =>
      onlyImages(await context.loaders.imagesByComment.load(parent.id)),
    attachments: async (parent, _, context) =>
      (await context.loaders.imagesByComment.load(parent.id)).map(withKind),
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
