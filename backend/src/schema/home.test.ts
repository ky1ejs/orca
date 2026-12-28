import { randomUUID } from 'node:crypto';
import type { ExecutionResult } from 'graphql';
import { createYoga } from 'graphql-yoga';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../__generated__/prisma/client.js';
import { createPrismaClient } from '../db/create-prisma-client.js';
import { createLoaders } from '../loaders.js';
import { schema } from './index.js';

describe('Home GraphQL against Postgres', () => {
  const prisma = createPrismaClient();
  const suffix = randomUUID();
  const now = new Date('2026-12-28T08:00:00Z');
  const cutoff = new Date('2026-12-26T08:00:00Z');
  const recent = new Date(cutoff.getTime() + 1);
  const previous = new Date('2026-12-28T07:00:00Z');
  let userId: string;
  let otherUserId: string;
  const workspaces: Record<string, string> = {};
  let number = 0;

  const yoga = createYoga({
    schema,
    maskedErrors: false,
    context: ({ request }) => ({
      prisma,
      userId: request.headers.get('x-test-viewer') ?? userId,
      loaders: createLoaders(prisma),
    }),
  });

  async function query(source: string, variableValues = {}, viewer = userId) {
    const response = await yoga.fetch('http://local/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-viewer': viewer },
      body: JSON.stringify({ query: source, variables: variableValues }),
    });
    return (await response.json()) as ExecutionResult;
  }

  const project = (
    name: string,
    workspace = 'member',
    data: Partial<Prisma.ProjectUncheckedCreateInput> = {},
  ) =>
    prisma.project.create({
      data: { name, workspaceId: workspaces[workspace], updatedAt: cutoff, ...data },
    });

  const task = (
    title: string,
    workspace = 'member',
    data: Partial<Prisma.TaskUncheckedCreateInput> = {},
  ) =>
    prisma.task.create({
      data: {
        title,
        workspaceId: workspaces[workspace],
        sequenceNumber: ++number,
        displayId: `HOME-${suffix}-${number}`,
        updatedAt: cutoff,
        ...data,
      },
    });

  const decision = (
    question: string,
    workspace = 'member',
    data: Partial<Prisma.DecisionUncheckedCreateInput> = {},
  ) =>
    prisma.decision.create({
      data: {
        question,
        workspaceId: workspaces[workspace],
        number: ++number,
        askerType: 'PERSON',
        createdById: userId,
        deciderId: userId,
        createdAt: cutoff,
        ...data,
      },
    });

  beforeAll(async () => {
    async function user(name: string) {
      return prisma.user.create({
        data: { name, email: `${name}-${suffix}@orca.local`, passwordHash: 'fixture' },
      });
    }
    userId = (await user('home')).id;
    otherUserId = (await user('other')).id;

    for (const name of ['member', 'second', 'private', 'deleted']) {
      const owner = name === 'private' ? otherUserId : userId;
      workspaces[name] = (
        await prisma.workspace.create({
          data: {
            name,
            slug: `${name}-${suffix}`,
            createdById: owner,
            deletedAt: name === 'deleted' ? cutoff : null,
            memberships: { create: { userId: owner, role: 'OWNER' } },
          },
        })
      ).id;
    }
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  });

  afterEach(() => vi.useRealTimers());

  afterAll(async () => {
    const where = { workspaceId: { in: Object.values(workspaces) } };
    await prisma.decision.deleteMany({ where });
    await prisma.pullRequest.deleteMany({ where });
    await prisma.task.deleteMany({ where });
    await prisma.project.deleteMany({ where });
    await prisma.workspace.deleteMany({ where: { id: where.workspaceId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  it('ranks and counts the whole queue across workspaces, deduplicating blockers at each level', async () => {
    const blocked = await project('Waiting project');
    const shared = await task('Shared', 'member', { projectId: blocked.id });
    await task('Second project task', 'member', { projectId: blocked.id });
    await task('Done', 'member', { projectId: blocked.id, status: 'DONE' });
    await task('Cancelled', 'member', { projectId: blocked.id, status: 'CANCELLED' });
    await task('Archived', 'member', { projectId: blocked.id, archivedAt: cutoff });
    const newer = await decision('Shared blocker', 'member', {
      createdAt: recent,
      blockedTasks: { connect: [{ id: shared.id }] },
    });
    const older = await decision('Old action', 'member', {
      kind: 'DO',
      blockedTasks: { connect: [{ id: shared.id }] },
    });
    const top = await decision('Project blocker', 'member', {
      blockedProjects: { connect: [{ id: blocked.id }] },
      blockedTasks: { connect: [{ id: shared.id }] },
    });
    const across = await decision('Other workspace', 'second');
    await decision('Closed', 'member', { status: 'ANSWERED' });
    await decision('Someone else', 'member', { deciderId: otherUserId });
    await decision('Private', 'private');
    await decision('Deleted workspace', 'deleted');

    const result = await query(`{
      home(limit: 3) {
        waitingTotal
        needsYou { totalCount items { blockedTaskCount decision { id title } } }
        decisions { totalCount items { decision { id } } }
        actions { totalCount items { decision { id } } }
      }
    }`);

    expect(result.errors).toBeUndefined();
    expect(result.data?.home).toEqual({
      waitingTotal: 2,
      needsYou: {
        totalCount: 4,
        items: [
          { decision: { id: top.id, title: 'Project blocker' }, blockedTaskCount: 2 },
          { decision: { id: older.id, title: 'Old action' }, blockedTaskCount: 1 },
          { decision: { id: newer.id, title: 'Shared blocker' }, blockedTaskCount: 1 },
        ],
      },
      decisions: {
        totalCount: 3,
        items: [top, newer, across].map(({ id }) => ({ decision: { id } })),
      },
      actions: { totalCount: 1, items: [{ decision: { id: older.id } }] },
    });

    const filtered = await query(
      'query($id: ID) { home(workspaceId: $id) { waitingTotal needsYou { totalCount } } }',
      { id: workspaces.second },
    );
    expect(filtered.errors).toBeUndefined();
    expect(filtered.data?.home).toEqual({ waitingTotal: 0, needsYou: { totalCount: 1 } });
  });

  it('uses a sharp 48-hour cutoff, latest task activity, and noncancelled project totals', async () => {
    const moving = await project('Moving');
    const quiet = await project('Quiet');
    const changed = await task('Linked a PR', 'member', {
      projectId: moving.id,
      status: 'IN_REVIEW',
      pullRequestsChangedAt: recent,
    });
    await task('Done', 'member', { projectId: moving.id, status: 'DONE' });
    await task('Cancelled', 'member', { projectId: moving.id, status: 'CANCELLED' });
    await task('Archived', 'member', { projectId: moving.id, archivedAt: cutoff });
    await task('At boundary', 'member', { projectId: quiet.id, status: 'IN_PROGRESS' });
    await task('Also quiet', 'member', { projectId: quiet.id, status: 'IN_REVIEW' });
    const privateProject = await project('Private', 'private');
    await task('Private task', 'private', {
      projectId: privateProject.id,
      status: 'IN_PROGRESS',
      updatedAt: recent,
    });

    const result = await query(`{
      home {
        moving { totalCount items { projectId doneCount taskCount latestTask { id changedAt } } }
        goneQuiet { totalCount items { id kind changedAt quietForSeconds } }
      }
    }`);

    expect(result.errors).toBeUndefined();
    expect(result.data?.home).toMatchObject({
      moving: {
        totalCount: 1,
        items: [
          {
            projectId: moving.id,
            doneCount: 1,
            taskCount: 2,
            latestTask: { id: changed.id, changedAt: recent.toISOString() },
          },
        ],
      },
      goneQuiet: {
        totalCount: 3,
        items: [
          {
            id: quiet.id,
            kind: 'PROJECT',
            changedAt: cutoff.toISOString(),
            quietForSeconds: 172800,
          },
          { kind: 'TASK' },
          { kind: 'TASK' },
        ],
      },
    });
    const limited = await query('{ home(limit: 1) { goneQuiet { totalCount items { id } } } }');
    expect(limited.data?.home).toEqual({
      goneQuiet: { totalCount: 3, items: [{ id: quiet.id }] },
    });
  });

  it('gives the same failure for absent, deleted and nonmember workspaces and rejects invalid limits', async () => {
    for (const id of [workspaces.private, workspaces.deleted, 'unknown']) {
      const result = await query('query($id: ID) { home(workspaceId: $id) { waitingTotal } }', {
        id,
      });
      expect(result.errors).toMatchObject([
        { message: 'Workspace not found', extensions: { code: 'NOT_FOUND' } },
      ]);
    }
    for (const limit of [0, 101]) {
      const result = await query(`{ home(limit: ${limit}) { waitingTotal } }`);
      expect(result.errors).toMatchObject([{ extensions: { code: 'BAD_USER_INPUT' } }]);
    }
  });

  it('shows mergers and done projects after a per-person visit until a later snapshot is acknowledged', async () => {
    const source = `{ home(limit: 1) {
      asOf lastVisitedAt
      sinceLastVisit { totalCount items { id kind completedAt number } }
    } }`;
    const visit = 'mutation($asOf: DateTime!) { recordHomeVisit(asOf: $asOf) }';
    const first = await query(source);
    expect(first.errors).toBeUndefined();
    expect(first.data?.home).toEqual({
      asOf: now.toISOString(),
      lastVisitedAt: null,
      sinceLastVisit: { totalCount: 0, items: [] },
    });
    expect((await query(visit, { asOf: previous.toISOString() })).errors).toBeUndefined();

    const finished = await project('Done since visit', 'second', {
      completedAt: new Date('2026-12-28T07:30:00Z'),
    });
    await project('At the previous visit', 'member', { completedAt: previous });
    await project('Private done', 'private', { completedAt: now });
    const linked = await task('Task with PR');
    const merged = await prisma.pullRequest.create({
      data: {
        githubId: BigInt(`0x${suffix.slice(0, 12).replace('-', '')}`),
        number: 15,
        title: 'Merged since visit',
        url: 'https://github.com/example/repository/pull/15',
        repository: 'example/repository',
        headBranch: 'feature',
        author: 'test',
        status: 'MERGED',
        taskId: linked.id,
        workspaceId: linked.workspaceId,
        mergedAt: now,
        updatedAt: new Date(now.getTime() + 1),
      },
    });
    const result = await query(source);
    expect(result.errors).toBeUndefined();
    expect(result.data?.home).toEqual({
      asOf: now.toISOString(),
      lastVisitedAt: previous.toISOString(),
      sinceLastVisit: {
        totalCount: 2,
        items: [
          { id: merged.id, kind: 'PULL_REQUEST', number: 15, completedAt: now.toISOString() },
        ],
      },
    });
    const all = await query('{ home { sinceLastVisit { items { id } } } }');
    expect(all.data?.home).toEqual({
      sinceLastVisit: { items: [{ id: merged.id }, { id: finished.id }] },
    });

    const other = await query(source, {}, otherUserId);
    expect(other.data?.home).toMatchObject({ lastVisitedAt: null });
    expect((await query(visit, { asOf: '2026-12-29T08:00:00Z' })).errors).toMatchObject([
      { extensions: { code: 'BAD_USER_INPUT' } },
    ]);
    for (const asOf of [now, previous]) {
      expect((await query(visit, { asOf: asOf.toISOString() })).data).toEqual({
        recordHomeVisit: true,
      });
    }
    expect((await query(source)).data?.home).toMatchObject({
      lastVisitedAt: now.toISOString(),
      sinceLastVisit: { totalCount: 0, items: [] },
    });
  });
});
