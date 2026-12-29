import { randomUUID } from 'node:crypto';
import type { ExecutionResult } from 'graphql';
import { createYoga } from 'graphql-yoga';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../__generated__/prisma/client.js';
import { verifyJwt } from '../auth/jwt.js';
import { createPrismaClient } from '../db/create-prisma-client.js';
import { createLoaders } from '../loaders.js';
import { pubsub } from '../pubsub.js';
import { schema } from './index.js';

describe('Home GraphQL against Postgres', () => {
  const sidebarQuery = 'query HomeNeedCount { home(limit: 1) { needsYou { totalCount } } }';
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
      pubsub,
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

    for (const name of ['member', 'second', 'private', 'deleted', 'membership']) {
      const owner = name === 'private' || name === 'membership' ? otherUserId : userId;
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

  beforeEach(async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { lastHomeVisitAt: null, homeCompletionSnapshot: null },
    });
    vi.stubEnv('JWT_SECRET', 'home-visit-test-only');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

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

  it('reports consequence edits since reopening even behind a full activity page', async () => {
    const item = await decision('Which route?', 'member', {
      options: [{ key: 'A', title: 'Ship', consequence: 'Deploy Tuesday' }],
    });
    await prisma.decisionAnswer.create({
      data: { decisionId: item.id, answeredAt: new Date(cutoff.getTime() - 1), reopenedAt: cutoff },
    });
    const event = {
      workspaceId: item.workspaceId,
      entityType: 'DECISION',
      entityId: item.id,
      actorType: 'USER',
      actorId: userId,
      action: 'UPDATED',
    } as const;
    await prisma.auditEvent.createMany({
      data: [
        { ...event, createdAt: new Date(cutoff.getTime() - 1), changes: [{ field: 'title' }] },
        { ...event, actorId: otherUserId, createdAt: now, changes: [{ field: 'question' }] },
        ...Array.from({ length: 101 }, () => ({
          ...event,
          createdAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
          changes: [{ field: 'status' }],
        })),
      ],
    });
    const blockedTask = await task('Waiting for the route');
    const blockedProject = await project('Route rollout');
    const result = await query(
      `mutation ($id: ID!, $task: ID!, $project: ID!) {
        updateDecision(id: $id, input: {
          options: [{ title: "Ship", consequence: "Deploy Friday" }]
          addBlockedTaskIds: [$task]
          addBlockedProjectIds: [$project]
        }) { askerChangedFieldsSinceReopen }
      }`,
      { id: item.id, task: blockedTask.id, project: blockedProject.id },
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.updateDecision).toEqual({
      askerChangedFieldsSinceReopen: [
        'status',
        'options',
        'blockedTasksAdded',
        'blockedProjectsAdded',
      ],
    });
    await prisma.decision.delete({ where: { id: item.id } });
    await prisma.task.delete({ where: { id: blockedTask.id } });
    await prisma.project.delete({ where: { id: blockedProject.id } });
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

    const full = await query(`{
      home(limit: 1, includeFullDecisionQueue: true) {
        needsYou {
          totalCount
          items {
            blockedTaskCount
            decision { id createdAt workspace { id name } askedBy { name type } }
          }
        }
        decisions { items { decision { id } } }
        actions { items { decision { id } } }
      }
    }`);
    expect(full.errors).toBeUndefined();
    expect(full.data?.home).toEqual({
      needsYou: {
        totalCount: 4,
        items: [
          { item: top, workspace: 'member', date: cutoff, blockedTaskCount: 2 },
          { item: older, workspace: 'member', date: cutoff, blockedTaskCount: 1 },
          { item: newer, workspace: 'member', date: recent, blockedTaskCount: 1 },
          { item: across, workspace: 'second', date: cutoff, blockedTaskCount: 0 },
        ].map(({ item, workspace, date, blockedTaskCount }) => ({
          decision: {
            id: item.id,
            createdAt: date.toISOString(),
            workspace: { id: workspaces[workspace], name: workspace },
            askedBy: { name: 'home', type: 'PERSON' },
          },
          blockedTaskCount,
        })),
      },
      decisions: { items: [{ decision: { id: top.id } }] },
      actions: { items: [{ decision: { id: older.id } }] },
    });

    const filtered = await query(
      'query($id: ID) { home(workspaceId: $id) { waitingTotal needsYou { totalCount } } }',
      { id: workspaces.second },
    );
    expect(filtered.errors).toBeUndefined();
    expect(filtered.data?.home).toEqual({ waitingTotal: 0, needsYou: { totalCount: 1 } });

    const sidebar = await query(sidebarQuery);
    expect(sidebar.errors).toBeUndefined();
    expect(sidebar.data?.home).toEqual({ needsYou: { totalCount: 4 } });
  });

  it('reads the sidebar count without a snapshot and follows membership changes', async () => {
    const overview = '{ home(limit: 1) { waitingTotal needsYou { totalCount } } }';
    const membership = { workspaceId: workspaces.membership, userId };
    const transaction = vi.spyOn(prisma, '$transaction');
    const readCount = vi.spyOn(prisma, '$queryRaw');

    async function expectParity(expected: number) {
      transaction.mockClear();
      readCount.mockClear();
      const sidebar = await query(sidebarQuery);
      expect(sidebar.errors).toBeUndefined();
      expect(sidebar.data?.home).toEqual({ needsYou: { totalCount: expected } });
      expect(transaction).not.toHaveBeenCalled();
      expect(readCount).toHaveBeenCalledTimes(1);
      const snapshot = await query(overview);
      expect(snapshot.errors).toBeUndefined();
      expect(snapshot.data?.home).toMatchObject({ needsYou: { totalCount: expected } });
    }

    try {
      const snapshot = await query(overview);
      const initial = (snapshot.data?.home as { needsYou: { totalCount: number } }).needsYou
        .totalCount;
      const hidden = await decision('Count me after joining', 'membership');
      try {
        await expectParity(initial);
        await prisma.workspaceMembership.create({ data: { ...membership, role: 'MEMBER' } });
        await expectParity(initial + 1);
        await prisma.workspaceMembership.delete({ where: { workspaceId_userId: membership } });
        await expectParity(initial);
      } finally {
        await prisma.workspaceMembership.deleteMany({ where: membership });
        await prisma.decision.delete({ where: { id: hidden.id } });
      }
    } finally {
      readCount.mockRestore();
      transaction.mockRestore();
    }
  });

  it('keeps fields requested alongside the count in merged selections and fragments', async () => {
    const result = await query(`
      query {
        snapshot: home { tally: needsYou { total: totalCount } }
        snapshot: home { ...Visit }
      }
      fragment Visit on Home { visitToken moving { totalCount } }
    `);
    expect(result.errors).toBeUndefined();
    expect(result.data?.snapshot).toEqual({
      tally: { total: expect.any(Number) },
      visitToken: expect.any(String),
      moving: { totalCount: expect.any(Number) },
    });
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
    const selection = 'needsYou { totalCount }';
    for (const id of [workspaces.private, workspaces.deleted, 'unknown']) {
      const result = await query(`query($id: ID) { home(workspaceId: $id) { ${selection} } }`, {
        id,
      });
      expect(result.errors).toMatchObject([
        { message: 'Workspace not found', extensions: { code: 'NOT_FOUND' } },
      ]);
    }
    for (const limit of [0, 101]) {
      const result = await query(`{ home(limit: ${limit}) { ${selection} } }`);
      expect(result.errors).toMatchObject([{ extensions: { code: 'BAD_USER_INPUT' } }]);
    }
  });

  const visit = 'mutation($token: String!) { recordHomeVisit(visitToken: $token) }';
  const completionQuery = `query($workspaceId: ID, $limit: Int) {
    home(workspaceId: $workspaceId, limit: $limit) {
      asOf lastVisitedAt visitToken
      sinceLastVisit { totalCount items { id kind completedAt number } }
    }
  }`;

  async function snapshot(variables = {}, viewer = userId) {
    type Completion = {
      asOf: string;
      lastVisitedAt: string | null;
      visitToken: string | null;
      sinceLastVisit: { totalCount: number; items: { id: string }[] };
    };
    const result = await query(completionQuery, variables, viewer);
    expect(result.errors).toBeUndefined();
    return result.data?.home as Completion;
  }

  async function acknowledge(token: string | null) {
    expect((await query(visit, { token })).data).toEqual({ recordHomeVisit: true });
  }

  function mergedPullRequest(linked: { id: string; workspaceId: string }, mergedAt: Date) {
    return {
      githubId: BigInt(`0x${suffix.slice(0, 12).replace('-', '')}`) + BigInt(++number),
      number: 15,
      title: 'Merged since visit',
      url: 'https://github.com/example/repository/pull/15',
      repository: 'example/repository',
      headBranch: 'feature',
      author: 'test',
      status: 'MERGED' as const,
      taskId: linked.id,
      workspaceId: linked.workspaceId,
      mergedAt,
    };
  }

  it('shows mergers and done projects after a per-person visit until a later snapshot is acknowledged', async () => {
    await project('Already done', 'member', { completedAt: previous });
    vi.setSystemTime(previous);
    const first = await snapshot();
    expect(first).toMatchObject({
      asOf: previous.toISOString(),
      lastVisitedAt: null,
      visitToken: expect.any(String),
      sinceLastVisit: { totalCount: 0, items: [] },
    });
    await acknowledge(first.visitToken);
    vi.setSystemTime(now);

    const finished = await project('Done since visit', 'second', {
      completedAt: new Date('2026-12-28T07:30:00Z'),
    });
    await project('Private done', 'private', { completedAt: now });
    const linked = await task('Task with PR');
    const merged = await prisma.pullRequest.create({
      data: { ...mergedPullRequest(linked, now), updatedAt: new Date(now.getTime() + 1) },
    });
    const result = await snapshot({ limit: 1 });
    expect(result).toMatchObject({
      asOf: now.toISOString(),
      lastVisitedAt: previous.toISOString(),
      sinceLastVisit: {
        totalCount: 2,
        items: [
          { id: merged.id, kind: 'PULL_REQUEST', number: 15, completedAt: now.toISOString() },
        ],
      },
    });
    expect((await snapshot()).sinceLastVisit.items.map(({ id }) => id)).toEqual([
      merged.id,
      finished.id,
    ]);

    expect((await snapshot({}, otherUserId)).lastVisitedAt).toBeNull();
    await acknowledge(result.visitToken);
    await acknowledge(first.visitToken);
    expect(await snapshot()).toMatchObject({
      lastVisitedAt: now.toISOString(),
      sinceLastVisit: { totalCount: 0, items: [] },
    });
  });

  it('keeps an older merge visible when its ingestion transaction commits after acknowledgement', async () => {
    vi.setSystemTime(previous);
    await acknowledge((await snapshot()).visitToken);
    vi.setSystemTime(now);

    const linked = await task('Delayed pull request');
    const mergedAt = new Date(previous.getTime() - 5000);
    const inserted = Promise.withResolvers<void>();
    const commit = Promise.withResolvers<void>();
    const delayed = prisma.$transaction(async (tx) => {
      const row = await tx.pullRequest.create({ data: mergedPullRequest(linked, mergedAt) });
      inserted.resolve();
      await commit.promise;
      return row;
    });
    try {
      await Promise.race([inserted.promise, delayed]);
      const later = await project('Completion committed out of order', 'member', {
        completedAt: now,
      });
      const beforeCommit = await snapshot();
      expect(beforeCommit.sinceLastVisit.items).toMatchObject([{ id: later.id }]);
      await acknowledge(beforeCommit.visitToken);
    } finally {
      commit.resolve();
      await delayed;
    }
    const merged = await delayed;

    vi.setSystemTime(new Date(now.getTime() + 1000));
    const afterCommit = await snapshot();
    expect(afterCommit.sinceLastVisit).toEqual({
      totalCount: 1,
      items: [
        { id: merged.id, kind: 'PULL_REQUEST', number: 15, completedAt: mergedAt.toISOString() },
      ],
    });
    await acknowledge(afterCommit.visitToken);
    await prisma.pullRequest.update({ where: { id: merged.id }, data: { mergedAt } });
    expect((await snapshot()).sinceLastVisit.totalCount).toBe(0);
  });

  it('keeps the newest database snapshot when request timestamps are out of order', async () => {
    vi.setSystemTime(previous);
    await acknowledge((await snapshot()).visitToken);
    vi.setSystemTime(now);
    const earlierRead = await snapshot();
    await project('Completed between the reads', 'member', { completedAt: now });
    vi.setSystemTime(new Date(now.getTime() - 1000));
    const laterRead = await snapshot();

    expect(laterRead.asOf < earlierRead.asOf).toBe(true);
    expect(earlierRead.sinceLastVisit.totalCount).toBe(0);
    expect(laterRead.sinceLastVisit.totalCount).toBe(1);
    await acknowledge(laterRead.visitToken);
    await acknowledge(earlierRead.visitToken);
    expect((await snapshot()).sinceLastVisit.totalCount).toBe(0);
  });

  it('pages a fixed completion backlog and leaves concurrent arrivals for the next visit', async () => {
    await acknowledge((await snapshot()).visitToken);
    const queryPage = `query($after: String, $workspaceId: ID) {
      homeCompletionPage(after: $after, workspaceId: $workspaceId) {
        items { id }
        nextCursor
        visitToken
      }
    }`;
    await prisma.project.createMany({
      data: Array.from({ length: 101 }, (_, index) => ({
        name: `Backlog ${index}`,
        workspaceId: workspaces.member,
        completedAt: now,
      })),
    });
    const first = await query(queryPage);
    expect(first.errors).toBeUndefined();
    const head = first.data!.homeCompletionPage as {
      items: { id: string }[];
      nextCursor: string;
      visitToken: string | null;
    };
    expect(head.items).toHaveLength(100);
    expect(head.nextCursor).toBeTruthy();
    expect(head.visitToken).toBeNull();

    // A delayed completion with an older timestamp would fall into the second page
    // without the cursor's upper database snapshot.
    const late = await project('Arrived between pages', 'member', { completedAt: cutoff });
    const second = await query(queryPage, { after: head.nextCursor });
    expect(second.errors).toBeUndefined();
    const tail = second.data!.homeCompletionPage as typeof head;
    expect(tail.items).toHaveLength(1);
    expect(tail.items[0].id).not.toBe(late.id);
    expect(new Set([...head.items, ...tail.items].map(({ id }) => id)).size).toBe(101);
    expect(tail.nextCursor).toBeNull();
    expect(tail.visitToken).toBeTruthy();

    for (const [workspaceId, viewer] of [
      [workspaces.member, userId],
      [null, otherUserId],
    ]) {
      const mismatched = await query(queryPage, { workspaceId, after: head.nextCursor }, viewer!);
      expect(mismatched.errors).toMatchObject([{ extensions: { code: 'BAD_USER_INPUT' } }]);
    }
    await acknowledge(tail.visitToken);
    expect((await snapshot()).sinceLastVisit.items).toMatchObject([{ id: late.id }]);
    const filtered = await query(queryPage, { workspaceId: workspaces.member });
    expect(filtered.data?.homeCompletionPage).toMatchObject({
      items: [{ id: late.id }],
      nextCursor: null,
      visitToken: null,
    });
  });

  it('does not acknowledge filtered reads, forged tokens or another person’s snapshot', async () => {
    vi.setSystemTime(previous);
    await acknowledge((await snapshot()).visitToken);
    vi.setSystemTime(now);
    const finished = await project('Complete in a different workspace', 'second', {
      completedAt: now,
    });

    const filtered = await snapshot({ workspaceId: workspaces.member });
    expect(filtered.visitToken).toBeNull();
    expect(filtered.sinceLastVisit.totalCount).toBe(0);
    expect((await query(visit, { token: filtered.visitToken })).errors).toBeDefined();

    const other = await snapshot({}, otherUserId);
    for (const token of [other.visitToken, filtered.asOf]) {
      expect((await query(visit, { token })).errors).toMatchObject([
        { extensions: { code: 'BAD_USER_INPUT' } },
      ]);
    }
    const all = await snapshot();
    expect(all.lastVisitedAt).toBe(previous.toISOString());
    expect(all.sinceLastVisit.items).toMatchObject([{ id: finished.id }]);
    await expect(verifyJwt(all.visitToken!)).rejects.toThrow('Token is scoped to another resource');
  });

  it('allows a Projects overview and creation only in the viewer’s workspaces', async () => {
    const visible = await project('Visible outcome', 'second', {
      doneWhen: [{ text: 'Ship the change', met: false }],
    });
    const started = await task('Started work', 'second', {
      projectId: visible.id,
      status: 'IN_PROGRESS',
      pullRequestsChangedAt: recent,
    });
    await task('Archived work', 'second', { projectId: visible.id, archivedAt: cutoff });
    const blocker = await decision('Approval', 'second', {
      blockedTasks: { connect: [{ id: started.id }] },
      blockedProjects: { connect: [{ id: visible.id }] },
    });
    await project('Private outcome', 'private');
    await project('Deleted workspace project', 'deleted');

    const result = await query(`{
      me { id }
      workspaces {
        id
        initiatives { id }
        projects {
          id doneWhen { met }
          blockingDecisions { id status decider { id } }
          tasks {
            id status pullRequestsChangedAt
            blockingDecisions { id status decider { id } }
          }
        }
      }
    }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.me).toEqual({ id: userId });
    const rows = result.data?.workspaces as { id: string; projects: unknown[] }[];
    expect(rows.map(({ id }) => id).sort()).toEqual([workspaces.member, workspaces.second].sort());
    const linked = [{ id: blocker.id, status: 'OPEN', decider: { id: userId } }];
    expect(rows.find(({ id }) => id === workspaces.second)?.projects).toContainEqual({
      id: visible.id,
      doneWhen: [{ met: false }],
      blockingDecisions: linked,
      tasks: [
        {
          id: started.id,
          status: 'IN_PROGRESS',
          pullRequestsChangedAt: recent.toISOString(),
          blockingDecisions: linked,
        },
      ],
    });

    const create = `mutation ($input: CreateProjectInput!) {
      createProject(input: $input) { name workspaceId doneWhen { met } }
    }`;
    const allowed = await query(create, {
      input: { name: 'New list', workspaceId: workspaces.second },
    });
    expect(allowed.errors).toBeUndefined();
    expect(allowed.data?.createProject).toEqual({
      name: 'New list',
      workspaceId: workspaces.second,
      doneWhen: [],
    });
    const forbidden = await query(create, {
      input: { name: 'Private list', workspaceId: workspaces.private },
    });
    expect(forbidden.errors).toBeDefined();
    expect(
      await prisma.project.findFirst({
        where: { name: 'Private list', workspaceId: workspaces.private },
      }),
    ).toBeNull();
  });

  it('reports one scalar impact per occurrence of a decision shared by 100 tasks', async () => {
    const target = await project('Shared impact');
    const archived = await project('Archived impact', 'member', { archivedAt: cutoff });
    const tasks = await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        task(`Shared task ${index}`, 'member', { projectId: target.id }),
      ),
    );
    const [done, cancelled, archivedTask] = await Promise.all([
      task('Done', 'member', { projectId: target.id, status: 'DONE' }),
      task('Cancelled', 'member', { projectId: target.id, status: 'CANCELLED' }),
      task('Archived', 'member', { projectId: target.id, archivedAt: cutoff }),
      task('In archived project', 'member', { projectId: archived.id }),
    ]);
    const blocker = await decision('Shared impact', 'member', {
      blockedProjects: { connect: [target, archived].map(({ id }) => ({ id })) },
      blockedTasks: {
        connect: [...tasks, done, cancelled, archivedTask].map(({ id }) => ({ id })),
      },
    });
    const selection = `
      query SharedImpact($project: ID!, $task: ID!) {
        project(id: $project) {
          blockingDecisions { ...Impact }
          tasks { id blockingDecisions { ...Impact } }
        }
        task(id: $task) { blockingDecisions { ...Impact } }
      }
      fragment Impact on Decision { id activeBlockedTaskCount }
    `;
    const variables = { project: target.id, task: tasks[0].id };
    const result = await query(selection, variables);
    expect(result.errors).toBeUndefined();
    const impact = { id: blocker.id, activeBlockedTaskCount: 100 };
    const projectData = result.data?.project as { tasks: { id: string }[] };
    expect(projectData.tasks).toHaveLength(102);
    expect(result.data).toEqual({
      project: {
        blockingDecisions: [impact],
        tasks: projectData.tasks.map(({ id }) => ({ id, blockingDecisions: [impact] })),
      },
      task: { blockingDecisions: [impact] },
    });
    const forbidden = await query(selection, variables, otherUserId);
    expect(forbidden.data).toEqual({ project: null, task: null });
    expect(forbidden.errors).toHaveLength(2);
  });

  it('rejects a stale quick answer after a fifth task reopens and allows a reviewed answer', async () => {
    const target = await project('Quick answer scope');
    await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        task(`Active ${index}`, 'member', { projectId: target.id }),
      ),
    );
    const fifth = await task('Fifth', 'member', { projectId: target.id, status: 'DONE' });
    const blocker = await decision('Quick answer', 'member', {
      blockedProjects: { connect: { id: target.id } },
      options: [{ key: 'A', title: 'Proceed' }],
      recommendedOption: 'A',
    });
    const before = await query(
      'query ($id: ID!) { decision(id: $id) { activeBlockedTaskCount updatedAt } }',
      { id: blocker.id },
    );
    const version = blocker.updatedAt.toISOString();
    expect(before.data).toEqual({ decision: { activeBlockedTaskCount: 4, updatedAt: version } });
    await prisma.task.update({ where: { id: fifth.id }, data: { status: 'TODO' } });
    const answer = `mutation ($id: ID!, $input: AnswerDecisionInput!) {
      answerDecision(id: $id, input: $input) { status }
    }`;
    const input = { chosenOption: 'A', ifUpdatedAt: version, quickAnswer: true };
    const stale = await query(answer, { id: blocker.id, input });
    expect(stale.errors?.[0]?.extensions?.code).toBe('DECISION_REVIEW_REQUIRED');
    expect(await prisma.decision.findUnique({ where: { id: blocker.id } })).toMatchObject({
      status: 'OPEN',
      updatedAt: blocker.updatedAt,
    });
    const reviewed = await query(answer, {
      id: blocker.id,
      input: { ...input, quickAnswer: false },
    });
    expect(reviewed.errors).toBeUndefined();
    expect(reviewed.data).toEqual({ answerDecision: { status: 'ANSWERED' } });
  });

  it('leaves a decision readable when its active task count cannot be loaded', async () => {
    const blocker = await decision('Unavailable impact');
    const count = vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('Unavailable'));
    try {
      const result = await query(
        'query ($id: ID!) { decision(id: $id) { id activeBlockedTaskCount } }',
        { id: blocker.id },
      );
      expect(result.data).toEqual({ decision: { id: blocker.id, activeBlockedTaskCount: null } });
      expect(result.errors?.[0]?.path).toEqual(['decision', 'activeBlockedTaskCount']);
    } finally {
      count.mockRestore();
    }
  });
});
