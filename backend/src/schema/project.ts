import { toUSVString } from 'node:util';
import { reference } from '../attachments/signed.js';
import { withKind } from './task-attachment.js';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import type { Project, Prisma } from '../__generated__/prisma/client.js';
import type {
  ProjectCheckInput,
  ProjectResolvers,
  QueryResolvers,
  MutationResolvers,
  SubscriptionResolvers,
} from '../__generated__/graphql.js';
import type { PrismaClient } from '../__generated__/prisma/client.js';
import { writeChange } from '../changes.js';
import type { ServerContext } from '../context.js';
import {
  requireInitiativeAccess,
  requireProjectAccess,
  requireWorkspaceAccess,
  workspaceScopedSubscription,
} from '../auth/workspace.js';
import { insertAuditEvent, recordAuditEvent } from '../audit/record-event.js';
import { diffFields } from '../audit/diff.js';
import { appendDescription, descriptionAppendText, lockForUpdate } from './guarded-update.js';
import {
  checkMetadataInput,
  mergeMetadata,
  metadataEntries,
  readMetadata,
} from './task-metadata.js';
import { invalidInput } from './errors.js';
import { isDatabaseJsonString } from './json-string.js';

const projectChecks = z.array(z.object({ text: z.string(), met: z.boolean() }));

function checkDoneWhen(input: ProjectCheckInput[]): ProjectCheckInput[] {
  if (input.some(({ text }) => !text.trim() || !isDatabaseJsonString(text))) {
    throw invalidInput(
      'Done when checks must have non-blank, valid Unicode text without NUL characters',
    );
  }
  return input;
}

async function validateInitiativeBelongsToWorkspace(
  prisma: PrismaClient,
  initiativeId: string,
  workspaceId: string,
  userId: string,
): Promise<void> {
  const { initiative } = await requireInitiativeAccess(prisma, initiativeId, userId);
  if (initiative.workspaceId !== workspaceId) {
    throw new GraphQLError('Initiative does not belong to this workspace', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
}

export const projectResolvers = {
  Query: {
    project: async (_parent, args, context) => {
      const { project } = await requireProjectAccess(context.prisma, args.id, context.userId);
      return project;
    },
  } satisfies Pick<QueryResolvers, 'project'>,
  Mutation: {
    createProject: async (_parent, args, context) => {
      await requireWorkspaceAccess(context.prisma, args.input.workspaceId, context.userId);

      if (args.input.initiativeId) {
        await validateInitiativeBelongsToWorkspace(
          context.prisma,
          args.input.initiativeId,
          args.input.workspaceId,
          context.userId,
        );
      }

      const doneWhen = args.input.doneWhen && checkDoneWhen(args.input.doneWhen);
      const metadata =
        args.input.metadata &&
        mergeMetadata({}, checkMetadataInput(args.input.metadata), 'project').metadata;

      const project = await writeChange(context, 'projectChanged', (tx) =>
        tx.project.create({
          data: {
            name: args.input.name,
            description: args.input.description,
            defaultDirectory: args.input.defaultDirectory ?? null,
            workspaceId: args.input.workspaceId,
            initiativeId: args.input.initiativeId ?? null,
            ...(doneWhen && { doneWhen }),
            ...(metadata && { metadata }),
          },
        }),
      );
      recordAuditEvent(context.prisma, {
        entityType: 'PROJECT',
        entityId: project.id,
        action: 'CREATED',
        actorType: 'USER',
        actorId: context.userId,
        workspaceId: project.workspaceId,
      });
      return project;
    },
    updateProject: async (_parent, args, context) => {
      const { project: existingProject } = await requireProjectAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      const appendText = descriptionAppendText(args.input);
      const doneWhen = args.input.doneWhen && checkDoneWhen(args.input.doneWhen);
      const metadata = args.input.metadata && checkMetadataInput(args.input.metadata);
      const data: Prisma.ProjectUncheckedUpdateInput = {};
      if (args.input.name != null) data.name = args.input.name;
      if (args.input.description !== undefined) data.description = args.input.description;
      if (args.input.defaultDirectory !== undefined)
        data.defaultDirectory = args.input.defaultDirectory;

      if (args.input.initiativeId !== undefined) {
        if (args.input.initiativeId) {
          await validateInitiativeBelongsToWorkspace(
            context.prisma,
            args.input.initiativeId,
            existingProject.workspaceId,
            context.userId,
          );
          data.initiativeId = args.input.initiativeId;
        } else {
          data.initiativeId = null;
        }
      }

      const wasDone = existingProject.completedAt != null;
      const done = args.input.done ?? wasDone;
      if (done !== wasDone) data.completedAt = done ? new Date() : null;

      const auditChanges = diffFields(
        existingProject,
        {
          ...(args.input.name != null && { name: args.input.name }),
          ...(args.input.description !== undefined && { description: args.input.description }),
          ...(args.input.defaultDirectory !== undefined && {
            defaultDirectory: args.input.defaultDirectory,
          }),
        },
        ['name', 'description', 'defaultDirectory'],
      );

      if (done !== wasDone) {
        auditChanges.push({ field: 'done', oldValue: String(wasDone), newValue: String(done) });
      }

      if (
        args.input.initiativeId !== undefined &&
        args.input.initiativeId !== existingProject.initiativeId
      ) {
        const [oldInit, newInit] = await Promise.all([
          existingProject.initiativeId
            ? context.prisma.initiative.findUnique({
                where: { id: existingProject.initiativeId },
              })
            : null,
          args.input.initiativeId
            ? context.prisma.initiative.findUnique({
                where: { id: args.input.initiativeId },
              })
            : null,
        ]);
        auditChanges.push(
          {
            field: 'initiativeId',
            oldValue: existingProject.initiativeId ?? null,
            newValue: args.input.initiativeId ?? null,
          },
          { field: 'initiative', oldValue: oldInit?.name ?? null, newValue: newInit?.name ?? null },
        );
      }

      // Compare and merge against the stored state while holding the row lock.
      const guarded =
        args.input.ifUpdatedAt != null ||
        appendText != null ||
        doneWhen != null ||
        metadata != null;
      return writeChange(context, 'projectChanged', async (tx) => {
        if (guarded) await lockForUpdate(tx, 'Project', args.id, args.input.ifUpdatedAt);
        const where = { id: args.id };
        if (doneWhen || metadata) {
          const current = await tx.project.findUniqueOrThrow({ where });
          if (doneWhen) {
            const oldValue = JSON.stringify(projectChecks.parse(current.doneWhen));
            const newValue = JSON.stringify(projectChecks.parse(doneWhen));
            if (oldValue !== newValue) {
              data.doneWhen = doneWhen;
              auditChanges.push({ field: 'doneWhen', oldValue, newValue });
            }
          }
          if (metadata) {
            const merged = mergeMetadata(readMetadata(current), metadata, 'project');
            if (merged.changes.length > 0) {
              data.metadata = merged.metadata;
              auditChanges.push(...merged.changes);
            }
          }
        }
        let updated =
          !guarded || Object.keys(data).length > 0
            ? await tx.project.update({ where, data })
            : undefined;
        if (appendText != null) {
          await appendDescription(tx, 'Project', args.id, appendText);
          updated = undefined;
          auditChanges.push({ field: 'descriptionAppended', oldValue: null, newValue: appendText });
        }
        const project = updated ?? (await tx.project.findUniqueOrThrow({ where }));
        if (auditChanges.length > 0) {
          await insertAuditEvent(tx, {
            entityType: 'PROJECT',
            entityId: project.id,
            action: 'UPDATED',
            actorType: 'USER',
            actorId: context.userId,
            workspaceId: project.workspaceId,
            // The PostgreSQL adapter replaces lone surrogates in legacy text columns.
            // Make the audit JSON match the text the adapter stores.
            changes: auditChanges.map(({ newValue, ...change }) => ({
              ...change,
              newValue: newValue === null ? null : toUSVString(newValue),
            })),
          });
        }
        return project;
      });
    },
    archiveProject: async (_parent, args, context) => {
      await requireProjectAccess(context.prisma, args.id, context.userId);
      const project = await writeChange(context, 'projectChanged', (tx) =>
        tx.project.update({ where: { id: args.id }, data: { archivedAt: new Date() } }),
      );
      recordAuditEvent(context.prisma, {
        entityType: 'PROJECT',
        entityId: project.id,
        action: 'ARCHIVED',
        actorType: 'USER',
        actorId: context.userId,
        workspaceId: project.workspaceId,
      });
      return project;
    },
  } satisfies Pick<MutationResolvers, 'createProject' | 'updateProject' | 'archiveProject'>,
  Subscription: {
    projectChanged: {
      subscribe: async (_parent: unknown, args: { workspaceId: string }, context) => {
        await requireWorkspaceAccess(context.prisma, args.workspaceId, context.userId);
        return workspaceScopedSubscription(
          context.pubsub.subscribe('projectChanged'),
          context.prisma,
          args.workspaceId,
          context.userId,
        );
      },
      // WS DataLoaders persist across subscription events — clear stale entry
      // so the tasks field resolver fetches fresh data from the DB.
      resolve: (payload: Project, _args: unknown, context: ServerContext) => {
        context.loaders.tasksByProjectId.clear(payload.id);
        context.loaders.attachmentsByProjectId.clear(payload.id);
        return payload;
      },
    },
  } satisfies Pick<SubscriptionResolvers, 'projectChanged'>,
  Project: {
    doneWhen: (parent) => projectChecks.parse(parent.doneWhen),
    metadata: (parent) => metadataEntries(parent),
    blockingDecisions: (parent, _args, context) =>
      context.prisma.decision.findMany({
        where: { blockedProjects: { some: { id: parent.id } } },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    attachments: async (parent, _, context) =>
      (await context.loaders.attachmentsByProjectId.load(parent.id)).map((row) =>
        withKind({ ...row, reference: reference(row.id) }),
      ),
    tasks: (parent, _args, context) => {
      return context.loaders.tasksByProjectId.load(parent.id);
    },
    workspace: async (parent, _args, context) => {
      const ws = await context.loaders.workspaceById.load(parent.workspaceId);
      if (!ws) {
        throw new GraphQLError(`Workspace ${parent.workspaceId} not found`, {
          extensions: { code: 'NOT_FOUND' },
        });
      }
      return ws;
    },
    initiative: (parent, _args, context) => {
      if (!parent.initiativeId) return null;
      return context.loaders.initiativeById.load(parent.initiativeId);
    },
  } satisfies ProjectResolvers,
};
