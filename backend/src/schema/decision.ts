import { staged } from '../attachments/signed.js';
import { onlyImages, withKind } from './task-attachment.js';

import { GraphQLError } from 'graphql';
import { streamDecisions, type DecisionStreamEvent } from '../change-feed/decision-stream.js';
import type {
  Decision,
  DecisionAnswer,
  DecisionStatus,
  Prisma,
  PrismaClient,
  Project,
  Task,
  Workspace,
} from '../__generated__/prisma/client.js';
import type {
  DecisionAnswerResolvers,
  DecisionFilter,
  DecisionResolvers,
  MutationResolvers,
  QueryResolvers,
  SubscriptionResolvers,
  TaskResolvers,
} from '../__generated__/graphql.js';
import { writeChange } from '../changes.js';
import type { ServerContext } from '../context.js';
import { requireWorkspaceAccess, workspaceScopedSubscription } from '../auth/workspace.js';
import { insertAuditEvent, recordAuditEvent } from '../audit/record-event.js';
import { invalidInput } from './errors.js';
import { queryAuditEvents } from './audit-event.js';
import { decisionDisplayId, parseDecisionDisplayId } from './decision-display-id.js';
import { QUICK_ANSWER_TASK_LIMIT, readActiveDecisionImpact } from './decision-impact.js';
import { queueDecisionEmail } from '../notifications/notification-email.js';

/** A choice as stored in `Decision.options`. */
interface DecisionOption {
  key: string;
  title: string;
  consequence: string | null;
}

type AuditChange = { field: string; oldValue: string | null; newValue: string | null };

const MAX_OPTIONS = 10;
const MAX_QUESTION_LENGTH = 2_000;
const MAX_TITLE_LENGTH = 80;
const MAX_BACKGROUND_LENGTH = 50_000;
const MAX_OPTION_TITLE_LENGTH = 300;
const MAX_OPTION_CONSEQUENCE_LENGTH = 2_000;
const MAX_ASKER_NAME_LENGTH = 100;
const MAX_REASON_LENGTH = 5_000;
const MAX_ANSWER_LENGTH = 20_000;
const MAX_BLOCKED_TARGETS = 50;
const MAX_LIST_SIZE = 200;
const MAX_LOOKUP = 50;

/** How many decisions a list returns: `first`, kept between 1 and MAX_LIST_SIZE. */
function listSize(first: number | null | undefined): number {
  return Math.min(Math.max(first ?? 50, 1), MAX_LIST_SIZE);
}

/** Decision numbers are a Postgres INT; a bigger number in a display ID names no decision. */
export const MAX_DECISION_NUMBER = 2_147_483_647;

/** The stored options. Decisions only ever store what `toOptions` returns. */
function readOptions(decision: Pick<Decision, 'options'>): DecisionOption[] {
  return Array.isArray(decision.options) ? (decision.options as unknown as DecisionOption[]) : [];
}

function notFound(): GraphQLError {
  return new GraphQLError('Decision not found', { extensions: { code: 'NOT_FOUND' } });
}

/** Trimmed text, or an error when it is empty or too long. */
function requiredText(value: string, field: string, max: number): string {
  const text = value.trim();
  if (!text) throw invalidInput(`${field} can't be empty`);
  if (text.length > max) throw invalidInput(`${field} is longer than ${max} characters`);
  return text;
}

/** Trimmed text, null when blank, undefined when left out. */
function optionalText(
  value: string | null | undefined,
  field: string,
  max: number,
): string | null | undefined {
  if (value === undefined) return undefined;
  const text = value?.trim() ?? '';
  if (!text) return null;
  if (text.length > max) throw invalidInput(`${field} is longer than ${max} characters`);
  return text;
}

function optionalTitle(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const title = value?.trim() || null;
  if (title && [...title].length > MAX_TITLE_LENGTH) {
    throw invalidInput(`The title is longer than ${MAX_TITLE_LENGTH} characters`);
  }
  return title;
}

function toOptions(input: Array<{ title: string; consequence?: string | null }>): DecisionOption[] {
  if (input.length > MAX_OPTIONS) {
    throw invalidInput(`A decision can have at most ${MAX_OPTIONS} options`);
  }
  return input.map((option, index) => ({
    key: String.fromCharCode(65 + index),
    title: requiredText(option.title, 'An option title', MAX_OPTION_TITLE_LENGTH),
    consequence:
      optionalText(option.consequence, 'An option consequence', MAX_OPTION_CONSEQUENCE_LENGTH) ??
      null,
  }));
}

/** The option's key upper-cased, or an error when no option has it. */
function optionKey(key: string, options: DecisionOption[], field: string): string {
  const normalized = key.trim().toUpperCase();
  if (!options.some((option) => option.key === normalized)) {
    throw invalidInput(
      options.length
        ? `${field} must be one of the option keys: ${options.map((o) => o.key).join(', ')}`
        : `${field} can't be set on a decision with no options`,
    );
  }
  return normalized;
}

async function requireMember(
  prisma: Prisma.TransactionClient | PrismaClient,
  workspaceId: string,
  userId: string,
): Promise<void> {
  const membership = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
  if (!membership) throw invalidInput('The decider must be a member of the workspace');
}

/** The tasks, all in the workspace, with duplicates dropped. */
async function requireTasksInWorkspace(
  prisma: PrismaClient,
  workspaceId: string,
  taskIds: readonly string[],
): Promise<Task[]> {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return [];
  if (ids.length > MAX_BLOCKED_TARGETS) {
    throw invalidInput(`A decision can block at most ${MAX_BLOCKED_TARGETS} tasks`);
  }
  const tasks = await prisma.task.findMany({ where: { id: { in: ids }, workspaceId } });
  if (tasks.length !== ids.length) {
    throw invalidInput('One or more blocked tasks are not in this workspace');
  }
  return tasks;
}

/** The active projects, all in the workspace, with duplicates dropped. */
async function requireProjectsInWorkspace(
  prisma: PrismaClient,
  workspaceId: string,
  projectIds: readonly string[],
): Promise<Project[]> {
  const ids = [...new Set(projectIds)];
  if (ids.length === 0) return [];
  if (ids.length > MAX_BLOCKED_TARGETS) {
    throw invalidInput(`A decision can block at most ${MAX_BLOCKED_TARGETS} projects`);
  }
  const projects = await prisma.project.findMany({
    where: { id: { in: ids }, workspaceId, archivedAt: null },
  });
  if (projects.length !== ids.length) {
    throw invalidInput('One or more blocked projects are not active in this workspace');
  }
  return projects;
}

/**
 * The decision for an ID or a display ID such as ORCA-D3, when the user is a
 * member of its workspace. Missing decisions and decisions the user can't see
 * give the same NOT_FOUND.
 */
export async function requireDecisionAccess(
  prisma: PrismaClient,
  ref: string,
  userId: string,
): Promise<{ decision: Decision; workspace: Workspace }> {
  const displayId = parseDecisionDisplayId(ref);
  let decision: Decision | null;
  if (displayId) {
    const workspace = await prisma.workspace.findUnique({
      where: { slug: displayId.slug },
    });
    const { number } = displayId;
    decision =
      workspace && number <= MAX_DECISION_NUMBER
        ? await prisma.decision.findUnique({
            where: { workspaceId_number: { workspaceId: workspace.id, number } },
          })
        : null;
  } else {
    decision = await prisma.decision.findUnique({ where: { id: ref } });
  }
  if (!decision) throw notFound();
  try {
    const { workspace } = await requireWorkspaceAccess(prisma, decision.workspaceId, userId);
    return { decision, workspace };
  } catch {
    throw notFound();
  }
}

/**
 * An answer must say what it means: on a decision with options, one option or
 * "none of these" with words; on an open question, words. An answer in words
 * with no option is what an asker misreads, so it isn't taken.
 */
function checkAnswer(
  hasOptions: boolean,
  input: { chosenOption: string | null; answer: string | null; noneOfTheOptions: boolean },
): void {
  if (!hasOptions) {
    if (input.noneOfTheOptions) throw invalidInput('This decision has no options to rule out');
    if (!input.answer) throw invalidInput('Give an answer');
    return;
  }
  if (input.chosenOption && input.noneOfTheOptions) {
    throw invalidInput('Choose an option or set noneOfTheOptions, not both');
  }
  if (input.noneOfTheOptions && !input.answer) {
    throw invalidInput('Say in the answer why none of the options fits');
  }
  if (!input.chosenOption && !input.noneOfTheOptions) {
    throw invalidInput(
      input.answer
        ? 'Choose the option your answer means, or set noneOfTheOptions if none fits'
        : 'Choose an option, or set noneOfTheOptions and give an answer',
    );
  }
}

function requireOpen(decision: Decision, action: string): void {
  if (decision.status !== 'OPEN') {
    throw invalidInput(`Only an open decision can be ${action}; this one is ${decision.status}`);
  }
}

/**
 * Changes the decision only while it still has `status`, so two people
 * answering or cancelling at once can't both succeed. The guarded update
 * locks the row until the linked blockers change with it.
 */
async function updateIfStatus(
  context: Pick<ServerContext, 'prisma' | 'pubsub'>,
  decision: Decision,
  data: Prisma.DecisionUncheckedUpdateManyInput,
  {
    blockers,
    guard = {},
    alongside,
  }: {
    blockers?: (
      tx: Prisma.TransactionClient,
    ) => Promise<Pick<Prisma.DecisionUpdateInput, 'blockedTasks' | 'blockedProjects'>>;
    guard?: Prisma.DecisionWhereInput;
    /** Other writes that must land with this change or not at all. */
    alongside?: (tx: Prisma.TransactionClient) => Promise<unknown>;
  } = {},
): Promise<Decision> {
  return writeChange(context, 'decisionChanged', async (tx) => {
    const { count } = await tx.decision.updateMany({
      where: { ...guard, id: decision.id, status: decision.status },
      data: { ...data, updatedAt: new Date() },
    });
    if (count === 0) throw invalidInput('The decision changed while you were acting on it');
    const updated = blockers
      ? await tx.decision.update({ where: { id: decision.id }, data: await blockers(tx) })
      : await tx.decision.findUniqueOrThrow({ where: { id: decision.id } });
    if (alongside) await alongside(tx);
    return updated;
  });
}

/** Records a change in the decision's activity. */
function afterChange(
  context: ServerContext,
  decision: Decision,
  action: 'CREATED' | 'UPDATED',
  changes: AuditChange[] = [],
): void {
  if (action === 'UPDATED' && changes.length === 0) return;
  recordAuditEvent(context.prisma, decisionAudit(context, decision, action, changes));
}

function decisionAudit(
  context: ServerContext,
  decision: Decision,
  action: 'CREATED' | 'UPDATED',
  changes: AuditChange[],
) {
  return {
    entityType: 'DECISION' as const,
    entityId: decision.id,
    action,
    actorType: 'USER' as const,
    actorId: context.userId,
    workspaceId: decision.workspaceId,
    changes,
  };
}

function change(field: string, oldValue: string | null, newValue: string | null): AuditChange[] {
  return oldValue === newValue ? [] : [{ field, oldValue, newValue }];
}

async function userName(context: ServerContext, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  return (await context.loaders.userById.load(userId))?.name ?? null;
}

/** The relation delta and the new activity entries, based on the locked decision. */
function blockerDelta<T extends { id: string }>(
  field: string,
  current: readonly T[],
  added: readonly T[],
  removedIds: ReadonlySet<string>,
  label: (item: T) => string,
  changes: AuditChange[],
) {
  const currentIds = new Set(current.map(({ id }) => id));
  const connect = added.filter(({ id }) => !currentIds.has(id));
  const disconnect = current.filter(({ id }) => removedIds.has(id));
  if (connect.length) changes.push(...change(`${field}Added`, null, connect.map(label).join(', ')));
  if (disconnect.length) {
    changes.push(...change(`${field}Removed`, disconnect.map(label).join(', '), null));
  }
  return {
    connect: connect.map(({ id }) => ({ id })),
    disconnect: disconnect.map(({ id }) => ({ id })),
  };
}

/**
 * Newest first: answered decisions by when they were answered, the rest by
 * when they were filed. The ID breaks ties, so a page's last ID is a cursor.
 */
function listOrder(
  status: DecisionStatus | null | undefined,
): Prisma.DecisionOrderByWithRelationInput[] {
  return status === 'ANSWERED'
    ? [{ answeredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
    : [{ createdAt: 'desc' }, { id: 'desc' }];
}

/** The where clause for a list's `filter`. */
function filterWhere(filter: DecisionFilter | null | undefined): Prisma.DecisionWhereInput[] {
  if (!filter) return [];
  const where: Prisma.DecisionWhereInput[] = [];
  const askerName = filter.askerName?.trim();
  if (askerName) {
    const name = { equals: askerName, mode: 'insensitive' as const };
    where.push({
      OR: [{ askerName: name }, { askerType: 'PERSON', createdBy: { name } }],
    });
  }
  if (filter.deciderId) where.push({ deciderId: filter.deciderId });
  if (filter.kind) {
    where.push(
      filter.kind === 'CHOOSE'
        ? { OR: [{ kind: 'CHOOSE' }, { kind: null }] }
        : { kind: filter.kind },
    );
  }
  if (filter.answeredSince) where.push({ answeredAt: { gt: filter.answeredSince } });
  if (filter.acknowledged != null) {
    where.push({
      status: 'ANSWERED',
      acknowledgedAt: filter.acknowledged ? { not: null } : null,
    });
  }
  const blockedTaskId = filter.blockedTaskId?.trim();
  if (blockedTaskId) {
    where.push({
      blockedTasks: {
        some: {
          OR: [
            { id: blockedTaskId },
            { displayId: { equals: blockedTaskId, mode: 'insensitive' } },
          ],
        },
      },
    });
  }
  const blockedProjectId = filter.blockedProjectId?.trim();
  if (blockedProjectId) {
    where.push({ blockedProjects: { some: { id: blockedProjectId, archivedAt: null } } });
  }
  return where;
}

/**
 * The decisions that come after `cursor` in list order. Paging by its sort
 * values rather than its place keeps a cursor working after that decision
 * leaves the list, such as an open decision answered between two pages.
 */
function afterCursor(
  cursor: Decision,
  status: DecisionStatus | null | undefined,
): Prisma.DecisionWhereInput | null {
  const byCreated: Prisma.DecisionWhereInput[] = [
    { createdAt: { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
  ];
  if (status !== 'ANSWERED') return { OR: byCreated };
  if (!cursor.answeredAt) return null;
  return {
    OR: [
      { answeredAt: { lt: cursor.answeredAt } },
      ...byCreated.map((tie) => ({ answeredAt: cursor.answeredAt, ...tie })),
    ],
  };
}

/**
 * One page of decisions: those matching `where`, in list order, after the
 * decision `after` (the last ID of the previous page) when given. The cursor
 * only has to be in `cursorScope`, so it outlives an answer or a new decider.
 */
async function listDecisions(
  prisma: PrismaClient,
  where: Prisma.DecisionWhereInput,
  cursorScope: Prisma.DecisionWhereInput,
  args: {
    status?: DecisionStatus | null;
    first?: number | null;
    after?: string | null;
    filter?: DecisionFilter | null;
  },
): Promise<Decision[]> {
  const scoped: Prisma.DecisionWhereInput[] = [
    where,
    ...(args.status ? [{ status: args.status }] : []),
    ...filterWhere(args.filter),
  ];
  if (args.after) {
    // Only a decision from this list's workspaces is a cursor, though it may since have left the list.
    const cursor = await prisma.decision.findFirst({
      where: { AND: [cursorScope, { id: args.after }] },
    });
    const after = cursor && afterCursor(cursor, args.status);
    if (!after) throw invalidInput('`after` is not a decision this list can page from');
    scoped.push(after);
  }
  return prisma.decision.findMany({
    where: { AND: scoped },
    orderBy: listOrder(args.status),
    take: listSize(args.first),
  });
}

function optionSummary(options: DecisionOption[]): string | null {
  return options.length
    ? JSON.stringify(options.map(({ key, title, consequence }) => [key, title, consequence]))
    : null;
}

/** The files on a decision's current answer, if it has one. */
function currentAnswerFiles(decision: Decision, context: ServerContext) {
  return decision.answeredAt
    ? context.loaders.imagesByAnswer.load({
        decisionId: decision.id,
        answeredAt: decision.answeredAt,
      })
    : Promise.resolve([]);
}

/** The files on an answer the decision had before it was reopened. */
function earlierAnswerFiles(answer: DecisionAnswer, context: ServerContext) {
  return context.loaders.imagesByAnswer.load({
    decisionId: answer.decisionId,
    answeredAt: answer.answeredAt,
  });
}

export const decisionResolvers = {
  Query: {
    decision: async (_parent, args, context) => {
      const { decision } = await requireDecisionAccess(context.prisma, args.id, context.userId);
      return decision;
    },
    decisionsByIds: async (_parent, args, context) => {
      if (args.ids.length > MAX_LOOKUP) {
        throw invalidInput(`Ask for at most ${MAX_LOOKUP} decisions at once`);
      }
      return Promise.all(
        args.ids.map((id) =>
          requireDecisionAccess(context.prisma, id, context.userId).then(
            ({ decision }) => decision,
            (error: unknown) => {
              if (error instanceof GraphQLError && error.extensions.code === 'NOT_FOUND') {
                return null;
              }
              throw error;
            },
          ),
        ),
      );
    },
    decisions: async (_parent, args, context) => {
      await requireWorkspaceAccess(context.prisma, args.workspaceId, context.userId);
      const scope = { workspaceId: args.workspaceId };
      return listDecisions(context.prisma, scope, scope, args);
    },
    myDecisions: async (_parent, args, context) => {
      const workspaces: Prisma.DecisionWhereInput = {
        workspace: { deletedAt: null, memberships: { some: { userId: context.userId } } },
      };
      return listDecisions(
        context.prisma,
        { ...workspaces, deciderId: context.userId },
        workspaces,
        args,
      );
    },
  } satisfies Pick<QueryResolvers, 'decision' | 'decisionsByIds' | 'decisions' | 'myDecisions'>,
  Mutation: {
    createDecision: async (_parent, args, context) => {
      const { input } = args;
      const { workspaceId } = input;
      await requireWorkspaceAccess(context.prisma, workspaceId, context.userId);

      const question = requiredText(input.question, 'The question', MAX_QUESTION_LENGTH);
      const title = optionalTitle(input.title);
      const background = optionalText(input.background, 'The background', MAX_BACKGROUND_LENGTH);
      const askerType = input.askerType ?? 'PERSON';
      const askerName = optionalText(input.askerName, 'The asker name', MAX_ASKER_NAME_LENGTH);
      if (askerType !== 'PERSON' && !askerName) {
        throw invalidInput(`An ${askerType.toLowerCase()} asker needs askerName`);
      }
      if (askerType === 'PERSON' && askerName) {
        throw invalidInput(
          'askerName is only for an agent or bot; a person asker is the account filing it',
        );
      }
      const options = toOptions(input.options ?? []);
      const recommendedOption = input.recommendedOption
        ? optionKey(input.recommendedOption, options, 'recommendedOption')
        : null;
      const recommendationReason = optionalText(
        input.recommendationReason,
        'The recommendation reason',
        MAX_REASON_LENGTH,
      );
      await requireMember(context.prisma, workspaceId, input.deciderId);
      const blockedTasks = await requireTasksInWorkspace(
        context.prisma,
        workspaceId,
        input.blockedTaskIds ?? [],
      );

      const blockedProjects = await requireProjectsInWorkspace(
        context.prisma,
        workspaceId,
        input.blockedProjectIds ?? [],
      );
      const decision = await writeChange(context, 'decisionChanged', async (tx) => {
        // The atomic increment locks the workspace row, so concurrent creates
        // get different numbers.
        const { decisionCounter } = await tx.workspace.update({
          where: { id: workspaceId },
          data: { decisionCounter: { increment: 1 } },
        });
        return tx.decision.create({
          data: {
            workspaceId,
            number: decisionCounter,
            question,
            title,
            kind: input.kind ?? null,
            background,
            options: options as unknown as Prisma.InputJsonValue,
            recommendedOption,
            recommendationReason,
            askerType,
            askerName,
            createdById: context.userId,
            deciderId: input.deciderId,
            blockedTasks: { connect: blockedTasks.map((task) => ({ id: task.id })) },
            blockedProjects: { connect: blockedProjects.map(({ id }) => ({ id })) },
          },
        });
      });
      afterChange(context, decision, 'CREATED');
      await queueDecisionEmail(context, decision.id, decision.deciderId);
      return decision;
    },
    updateDecision: async (_parent, args, context) => {
      const { input } = args;
      const { decision: existing } = await requireDecisionAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      requireOpen(existing, 'changed');

      const data: Prisma.DecisionUncheckedUpdateManyInput = {};
      const changes: AuditChange[] = [];

      if (input.question != null) {
        data.question = requiredText(input.question, 'The question', MAX_QUESTION_LENGTH);
        changes.push(...change('question', existing.question, data.question));
      }
      const title = optionalTitle(input.title);
      if (title !== undefined && title !== existing.title) {
        data.title = title;
        changes.push(...change('title', existing.title, title));
      }
      if (input.kind !== undefined && input.kind !== existing.kind) {
        data.kind = input.kind;
        changes.push(...change('kind', existing.kind, input.kind));
      }
      const background = optionalText(input.background, 'The background', MAX_BACKGROUND_LENGTH);
      if (background !== undefined) {
        data.background = background;
        changes.push(...change('background', existing.background, background));
      }

      const oldOptions = readOptions(existing);
      let options = oldOptions;
      if (input.options != null) {
        options = toOptions(input.options);
        data.options = options as unknown as Prisma.InputJsonValue;
        changes.push(...change('options', optionSummary(oldOptions), optionSummary(options)));
      }

      let recommendedOption = existing.recommendedOption;
      if (input.recommendedOption !== undefined) {
        recommendedOption = input.recommendedOption?.trim()
          ? optionKey(input.recommendedOption, options, 'recommendedOption')
          : null;
      } else if (input.options != null) {
        // Keys follow the new order, so the old key may now name another option.
        recommendedOption = null;
      }
      if (recommendedOption !== existing.recommendedOption) {
        data.recommendedOption = recommendedOption;
        changes.push(...change('recommendedOption', existing.recommendedOption, recommendedOption));
      }
      const reason = optionalText(
        input.recommendationReason,
        'The recommendation reason',
        MAX_REASON_LENGTH,
      );
      const newReason = reason !== undefined ? reason : recommendedOption ? undefined : null;
      if (newReason !== undefined && newReason !== existing.recommendationReason) {
        data.recommendationReason = newReason;
        changes.push(...change('recommendationReason', existing.recommendationReason, newReason));
      }

      if (input.deciderId != null && input.deciderId !== existing.deciderId) {
        if (context.userId !== existing.createdById && context.userId !== existing.deciderId) {
          throw new GraphQLError(
            'Only the member who filed this decision or its decider can hand it to someone else',
            { extensions: { code: 'FORBIDDEN' } },
          );
        }
        await requireMember(context.prisma, existing.workspaceId, input.deciderId);
        data.deciderId = input.deciderId;
        changes.push(
          ...change(
            'decider',
            await userName(context, existing.deciderId),
            await userName(context, input.deciderId),
          ),
        );
      }

      const added = await requireTasksInWorkspace(
        context.prisma,
        existing.workspaceId,
        input.addBlockedTaskIds ?? [],
      );
      const removedIds = new Set(input.removeBlockedTaskIds ?? []);
      const addedProjects = await requireProjectsInWorkspace(
        context.prisma,
        existing.workspaceId,
        input.addBlockedProjectIds ?? [],
      );
      const removedProjectIds = new Set(input.removeBlockedProjectIds ?? []);
      const changesBlockers =
        added.length > 0 ||
        removedIds.size > 0 ||
        addedProjects.length > 0 ||
        removedProjectIds.size > 0;
      const decision = await updateIfStatus(context, existing, data, {
        blockers: changesBlockers
          ? async (tx) => {
              const blockers: Pick<Prisma.DecisionUpdateInput, 'blockedTasks' | 'blockedProjects'> =
                {};
              if (added.length || removedIds.size) {
                const current = await tx.decision
                  .findUniqueOrThrow({ where: { id: existing.id } })
                  .blockedTasks({ select: { id: true, displayId: true } });
                blockers.blockedTasks = blockerDelta(
                  'blockedTasks',
                  current,
                  added,
                  removedIds,
                  (task) => task.displayId,
                  changes,
                );
              }

              if (addedProjects.length || removedProjectIds.size) {
                const current = await tx.decision
                  .findUniqueOrThrow({ where: { id: existing.id } })
                  .blockedProjects({ select: { id: true, name: true } });
                blockers.blockedProjects = blockerDelta(
                  'blockedProjects',
                  current,
                  addedProjects,
                  removedProjectIds,
                  (project) => project.name,
                  changes,
                );
              }

              return blockers;
            }
          : undefined,
        // Reopened summaries must see these edits when the change is published.
        alongside: async (tx) => {
          if (changes.length === 0) return;
          await insertAuditEvent(tx, decisionAudit(context, existing, 'UPDATED', changes));
        },
      });
      if (decision.deciderId !== existing.deciderId) {
        await queueDecisionEmail(context, decision.id, decision.deciderId);
      }
      return decision;
    },
    answerDecision: async (_parent, args, context) => {
      const { decision: existing } = await requireDecisionAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      requireOpen(existing, 'answered');
      const version = args.input.ifUpdatedAt;
      if (args.input.uploadIds?.length && !version)
        throw invalidInput('Provide the decision ifUpdatedAt with uploads');
      if (version && version.getTime() !== existing.updatedAt.getTime())
        throw invalidInput('The decision changed while you were acting on it');
      if (existing.deciderId !== context.userId) {
        throw new GraphQLError('Only the decider can answer this decision', {
          extensions: { code: 'FORBIDDEN' },
        });
      }
      const options = readOptions(existing);
      const chosenOption = args.input.chosenOption?.trim()
        ? optionKey(args.input.chosenOption, options, 'chosenOption')
        : null;
      const answer = optionalText(args.input.answer, 'The answer', MAX_ANSWER_LENGTH) ?? null;
      const noneOfTheOptions = args.input.noneOfTheOptions === true;
      // A DO or CHECK can be marked done with words, even when an older
      // caller supplied options. Explicit choices still use the usual validation.
      const action = existing.kind === 'DO' || existing.kind === 'CHECK';
      checkAnswer(options.length > 0 && (!action || !!chosenOption || noneOfTheOptions), {
        chosenOption,
        answer,
        noneOfTheOptions,
      });

      // Guarded on the decider too, so an answer can't land after the
      // decision was handed to someone else.
      const quickAnswer = args.input.quickAnswer === true;
      const answeredAt = new Date();
      const decision = await staged(
        context,
        existing.workspaceId,
        'DECISION_ANSWER',
        existing.id,
        args.input.uploadIds,
        (images, consume) =>
          updateIfStatus(
            context,
            existing,
            {
              status: 'ANSWERED',
              chosenOption,
              answer,
              noneOfTheOptions,
              answeredById: context.userId,
              answeredAt,
            },
            {
              guard: { deciderId: context.userId, updatedAt: version ?? existing.updatedAt },
              alongside:
                quickAnswer || images.length
                  ? async (tx) => {
                      // The decision row is locked by the guarded update. Read current task
                      // impact in the same transaction and roll back if it requires review.
                      if (quickAnswer) {
                        const impact = await readActiveDecisionImpact(tx, [existing.id]);
                        if ((impact.get(existing.id) ?? 0) >= QUICK_ANSWER_TASK_LIMIT) {
                          throw new GraphQLError('Open the decision before answering', {
                            extensions: { code: 'DECISION_REVIEW_REQUIRED' },
                          });
                        }
                      }
                      if (images.length) {
                        await consume(tx);
                        await tx.messageImage.createMany({
                          data: images.map((image) => ({
                            ...image,
                            decisionId: existing.id,
                            answeredAt,
                          })),
                        });
                      }
                    }
                  : undefined,
            },
          ),
      );
      afterChange(context, decision, 'UPDATED', [
        ...change('status', existing.status, decision.status),
        ...change('chosenOption', null, chosenOption),
        ...change('answer', null, answer),
        ...(noneOfTheOptions ? change('noneOfTheOptions', null, 'true') : []),
      ]);
      return decision;
    },
    cancelDecision: async (_parent, args, context) => {
      const { decision: existing } = await requireDecisionAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      requireOpen(existing, 'cancelled');
      const decision = await updateIfStatus(context, existing, { status: 'CANCELLED' });
      afterChange(context, decision, 'UPDATED', change('status', existing.status, decision.status));
      return decision;
    },
    reopenDecision: async (_parent, args, context) => {
      const { decision: existing } = await requireDecisionAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      if (existing.status === 'OPEN') throw invalidInput('This decision is already open');
      const { answeredAt } = existing;
      const { undo } = args;
      if (undo) {
        if (existing.deciderId !== context.userId) {
          throw new GraphQLError('Only the decider can undo this answer', {
            extensions: { code: 'FORBIDDEN' },
          });
        }
        if (existing.status !== 'ANSWERED' || answeredAt?.getTime() !== undo.answeredAt.getTime()) {
          throw invalidInput('This answer has already changed');
        }
        if (existing.acknowledgedAt && !undo.allowAcknowledged) {
          throw new GraphQLError('The asker has already acknowledged this answer.', {
            extensions: { code: 'ANSWER_ACKNOWLEDGED' },
          });
        }
      }
      const decision = await updateIfStatus(
        context,
        existing,
        {
          status: 'OPEN',
          chosenOption: null,
          answer: null,
          noneOfTheOptions: false,
          answeredById: null,
          answeredAt: null,
          acknowledgedAt: null,
          acknowledgedById: null,
        },
        {
          // Guarded on the answer too, so a reopen that read an older answer
          // can't move it to the history and clear a newer one.
          guard: undo
            ? {
                answeredAt,
                deciderId: context.userId,
                ...(undo.allowAcknowledged ? {} : { acknowledgedAt: null }),
              }
            : { answeredAt },
          // The old answer stays on the decision as an earlier answer, and in the activity.
          alongside: answeredAt
            ? (tx) =>
                tx.decisionAnswer.create({
                  data: {
                    decisionId: existing.id,
                    chosenOption: existing.chosenOption,
                    chosenOptionTitle:
                      readOptions(existing).find((o) => o.key === existing.chosenOption)?.title ??
                      null,
                    answer: existing.answer,
                    noneOfTheOptions: existing.noneOfTheOptions,
                    answeredById: existing.answeredById,
                    answeredAt,
                    reopenedById: context.userId,
                  },
                })
            : undefined,
        },
      );
      afterChange(context, decision, 'UPDATED', [
        ...change('status', existing.status, decision.status),
        ...change('chosenOption', existing.chosenOption, null),
        ...change('answer', existing.answer, null),
      ]);
      await queueDecisionEmail(context, decision.id, decision.deciderId);
      return decision;
    },
    acknowledgeDecision: async (_parent, args, context) => {
      const { decision: existing } = await requireDecisionAccess(
        context.prisma,
        args.id,
        context.userId,
      );
      if (existing.createdById !== context.userId) {
        throw new GraphQLError('Only the member who filed this decision can acknowledge it', {
          extensions: { code: 'FORBIDDEN' },
        });
      }
      if (existing.status !== 'ANSWERED') {
        throw invalidInput(
          `Only an answered decision can be acknowledged; this one is ${existing.status}`,
        );
      }
      if (existing.acknowledgedAt) return existing;
      // Guarded on the answer too, so an acknowledgement can't land on a
      // decision that was reopened and answered again in between.
      const decision = await updateIfStatus(
        context,
        existing,
        { acknowledgedAt: new Date(), acknowledgedById: context.userId },
        { guard: { answeredAt: existing.answeredAt } },
      );
      afterChange(context, decision, 'UPDATED', change('acknowledged', null, 'true'));
      return decision;
    },
  } satisfies Pick<
    MutationResolvers,
    | 'createDecision'
    | 'updateDecision'
    | 'answerDecision'
    | 'cancelDecision'
    | 'reopenDecision'
    | 'acknowledgeDecision'
  >,
  Subscription: {
    decisionChanged: {
      subscribe: async (_parent: unknown, args: { workspaceId: string }, context) => {
        await requireWorkspaceAccess(context.prisma, args.workspaceId, context.userId);
        return workspaceScopedSubscription(
          context.pubsub.subscribe('decisionChanged'),
          context.prisma,
          args.workspaceId,
          context.userId,
        );
      },
      resolve: (payload: Decision) => payload,
    },
    myDecisionChanged: {
      subscribe: (_parent: unknown, _args: Record<string, never>, context) =>
        streamDecisions(context.prisma, context.userId),
      resolve: (payload: DecisionStreamEvent) => payload,
    },
  } satisfies Pick<SubscriptionResolvers, 'decisionChanged' | 'myDecisionChanged'>,
  Decision: {
    title: (parent) => parent.title ?? parent.question,
    images: async (parent, _, context) => onlyImages(await currentAnswerFiles(parent, context)),
    attachments: async (parent, _, context) =>
      (await currentAnswerFiles(parent, context)).map(withKind),
    displayId: async (parent, _args, context) => {
      const workspace = await context.loaders.workspaceById.load(parent.workspaceId);
      if (!workspace) throw notFound();
      return decisionDisplayId(workspace.slug, parent.number);
    },
    workspace: async (parent, _args, context) => {
      const workspace = await context.loaders.workspaceById.load(parent.workspaceId);
      if (!workspace) throw notFound();
      return workspace;
    },
    options: (parent) => readOptions(parent),
    askedBy: async (parent, _args, context) => {
      const user = await context.loaders.userById.load(parent.createdById);
      return {
        type: parent.askerType,
        name: parent.askerName ?? user?.name ?? 'Deleted user',
        user,
      };
    },
    decider: async (parent, _args, context) => {
      const user = await context.loaders.userById.load(parent.deciderId);
      if (!user) throw new GraphQLError(`User ${parent.deciderId} not found`);
      return user;
    },
    answeredBy: (parent, _args, context) =>
      parent.answeredById ? context.loaders.userById.load(parent.answeredById) : null,
    acknowledgedBy: (parent, _args, context) =>
      parent.acknowledgedById ? context.loaders.userById.load(parent.acknowledgedById) : null,
    earlierAnswers: (parent, _args, context) =>
      context.prisma.decisionAnswer.findMany({
        where: { decisionId: parent.id },
        orderBy: [{ reopenedAt: 'desc' }, { id: 'desc' }],
      }),
    askerChangedFieldsSinceReopen: async (parent, _, { prisma }) => {
      const latest = await prisma.decisionAnswer.findFirst({
        where: { decisionId: parent.id },
        orderBy: [{ reopenedAt: 'desc' }, { id: 'desc' }],
        select: { reopenedAt: true },
      });
      if (!latest) return [];
      const events = await prisma.auditEvent.findMany({
        where: {
          entityType: 'DECISION',
          entityId: parent.id,
          actorType: 'USER',
          actorId: parent.createdById,
          createdAt: { gte: latest.reopenedAt },
        },
        select: { changes: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const fields = new Set<string>();
      for (const { changes } of events) {
        if (!Array.isArray(changes)) continue;
        for (const change of changes) {
          if (
            change &&
            typeof change === 'object' &&
            'field' in change &&
            typeof change.field === 'string'
          ) {
            fields.add(change.field);
          }
        }
      }
      return [...fields];
    },
    activeBlockedTaskCount: (parent, _args, context) =>
      context.loaders.activeBlockedTaskCountByDecisionId.load(parent.id),
    blockedTasks: (parent, _args, context) =>
      context.prisma.decision
        .findUniqueOrThrow({ where: { id: parent.id } })
        .blockedTasks({ orderBy: { sequenceNumber: 'asc' } }),
    blockedProjects: (parent, _args, context) =>
      context.prisma.project.findMany({
        where: { archivedAt: null, blockingDecisions: { some: { id: parent.id } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    activity: (parent, args, context) =>
      queryAuditEvents(
        context.prisma,
        { entityType: 'DECISION', entityId: parent.id },
        args.first ?? 20,
        args.after,
      ),
  } satisfies DecisionResolvers,
  DecisionAnswer: {
    images: async (parent, _, context) => onlyImages(await earlierAnswerFiles(parent, context)),
    attachments: async (parent, _, context) =>
      (await earlierAnswerFiles(parent, context)).map(withKind),
    answeredBy: (parent, _args, context) =>
      parent.answeredById ? context.loaders.userById.load(parent.answeredById) : null,
    reopenedBy: (parent, _args, context) =>
      parent.reopenedById ? context.loaders.userById.load(parent.reopenedById) : null,
  } satisfies DecisionAnswerResolvers,
  Task: {
    blockingDecisions: (parent, _args, context) =>
      context.loaders.blockingDecisionsByTaskId.load(parent.id),
  } satisfies Pick<TaskResolvers, 'blockingDecisions'>,
};
