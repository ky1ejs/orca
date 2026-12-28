import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  handlePullRequestOpenedOrEdited,
  handlePullRequestClosed,
  handlePullRequestReopened,
  handleReviewSubmitted,
  handleInstallationRepositoriesChanged,
  getWorkspacesFromInstallation,
  syncTaskLinkForPullRequestEvent,
} from './github-events.js';
import { syncPullRequestTaskLink } from './pr-task-link.js';
import { withTransactions } from '../test-support/transactions.js';

vi.mock('./pr-task-link.js', () => ({
  syncPullRequestTaskLink: vi.fn().mockResolvedValue('updated'),
}));

// Mock prisma
function createMockPrisma(overrides: Record<string, unknown> = {}) {
  return withTransactions({
    gitHubInstallation: {
      findMany: vi.fn().mockResolvedValue([
        {
          workspaceId: 'ws-1',
          observedRepositories: ['org/repo'],
          workspace: { slug: 'orca' },
        },
      ]),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    task: {
      findMany: vi.fn().mockResolvedValue([{ id: 'task-1', status: 'IN_PROGRESS' }]),
      findUnique: vi.fn().mockResolvedValue({ id: 'task-1', status: 'IN_PROGRESS' }),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'task-1', ...data })),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    pullRequest: {
      upsert: vi.fn().mockResolvedValue({}),
      findUnique: vi
        .fn()
        .mockResolvedValue({ taskId: 'task-1', workspaceId: 'ws-1', status: 'OPEN' }),
      update: vi.fn().mockResolvedValue({}),
      count: vi.fn().mockResolvedValue(0),
    },
    workspaceSettings: {
      findUnique: vi.fn().mockResolvedValue({
        autoCloseOnMerge: true,
        autoInReviewOnPrOpen: false,
      }),
      upsert: vi.fn().mockResolvedValue({
        autoCloseOnMerge: true,
        autoInReviewOnPrOpen: false,
      }),
    },
    ...overrides,
  }) as unknown as Parameters<typeof handlePullRequestOpenedOrEdited>[1];
}

function createMockPubsub() {
  return { publish: vi.fn(), subscribe: vi.fn() };
}

function createPrPayload(overrides: Record<string, unknown> = {}) {
  const { pull_request: prOverrides, ...rest } = overrides;
  return {
    action: 'opened',
    pull_request: {
      id: 100,
      number: 1,
      title: 'ORCA-42 Add feature',
      html_url: 'https://github.com/org/repo/pull/1',
      state: 'open',
      merged: false,
      draft: false,
      head: { ref: 'feat/ORCA-42-add-feature' },
      user: { login: 'testuser' },
      ...((prOverrides as object) ?? {}),
    },
    repository: { full_name: 'org/repo' },
    installation: { id: 123 },
    ...rest,
  };
}

describe('getWorkspacesFromInstallation', () => {
  it('returns workspaces that observe the repo', async () => {
    const prisma = createMockPrisma();
    const result = await getWorkspacesFromInstallation(prisma, 123, 'org/repo');
    expect(result).toEqual([{ workspaceId: 'ws-1', slug: 'orca' }]);
  });

  it('filters out workspaces that do not observe the repo', async () => {
    const prisma = createMockPrisma();
    const result = await getWorkspacesFromInstallation(prisma, 123, 'org/other-repo');
    expect(result).toEqual([]);
  });

  it('returns multiple workspaces when both observe the repo', async () => {
    const prisma = createMockPrisma({
      gitHubInstallation: {
        findMany: vi.fn().mockResolvedValue([
          {
            workspaceId: 'ws-1',
            observedRepositories: ['org/repo'],
            workspace: { slug: 'orca' },
          },
          {
            workspaceId: 'ws-2',
            observedRepositories: ['org/repo', 'org/other'],
            workspace: { slug: 'acme' },
          },
        ]),
      },
    });
    const result = await getWorkspacesFromInstallation(prisma, 123, 'org/repo');
    expect(result).toEqual([
      { workspaceId: 'ws-1', slug: 'orca' },
      { workspaceId: 'ws-2', slug: 'acme' },
    ]);
  });
});

describe('handlePullRequestOpenedOrEdited', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let pubsub: ReturnType<typeof createMockPubsub>;

  beforeEach(() => {
    prisma = createMockPrisma();
    pubsub = createMockPubsub();
  });

  it('marks the task changed when the PR is new to it, and only then', async () => {
    const payload = createPrPayload() as Parameters<typeof handlePullRequestOpenedOrEdited>[0];
    await handlePullRequestOpenedOrEdited(payload, prisma, pubsub);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();

    vi.mocked(prisma.pullRequest.findUnique).mockResolvedValue(null as never);
    await handlePullRequestOpenedOrEdited(payload, prisma, pubsub);
    expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), ['task-1']);
  });

  it('marks nothing when a PR naming two tasks is edited without moving', async () => {
    const twoTasks = [
      { id: 'task-1', status: 'IN_PROGRESS' },
      { id: 'task-2', status: 'IN_PROGRESS' },
    ];
    vi.mocked(prisma.task.findMany).mockResolvedValue(twoTasks as never);
    vi.mocked(prisma.pullRequest.findUnique).mockResolvedValue({ taskId: 'task-2' } as never);
    await handlePullRequestOpenedOrEdited(
      createPrPayload() as Parameters<typeof handlePullRequestOpenedOrEdited>[0],
      prisma,
      pubsub,
    );
    expect(prisma.pullRequest.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('creates PR record and links to task', async () => {
    await handlePullRequestOpenedOrEdited(
      createPrPayload() as Parameters<typeof handlePullRequestOpenedOrEdited>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { githubId: 100 },
        create: expect.objectContaining({
          taskId: 'task-1',
          title: 'ORCA-42 Add feature',
        }),
      }),
    );
    expect(pubsub.publish).toHaveBeenCalledWith('taskChanged', {
      id: 'task-1',
      status: 'IN_PROGRESS',
    });
  });

  it('skips when no installation', async () => {
    await handlePullRequestOpenedOrEdited(
      createPrPayload({ installation: undefined }) as Parameters<
        typeof handlePullRequestOpenedOrEdited
      >[0],
      prisma,
      pubsub,
    );
    expect(prisma.pullRequest.upsert).not.toHaveBeenCalled();
  });

  it('skips when repo is not observed', async () => {
    prisma = createMockPrisma({
      gitHubInstallation: {
        findMany: vi.fn().mockResolvedValue([
          {
            workspaceId: 'ws-1',
            observedRepositories: ['org/other-repo'],
            workspace: { slug: 'orca' },
          },
        ]),
      },
    });

    await handlePullRequestOpenedOrEdited(
      createPrPayload() as Parameters<typeof handlePullRequestOpenedOrEdited>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.upsert).not.toHaveBeenCalled();
  });

  it('auto-transitions to IN_REVIEW when enabled and not draft', async () => {
    const autoReviewSettings = {
      autoCloseOnMerge: true,
      autoInReviewOnPrOpen: true,
    };
    prisma.workspaceSettings.findUnique = vi.fn().mockResolvedValue(autoReviewSettings);
    prisma.workspaceSettings.upsert = vi.fn().mockResolvedValue(autoReviewSettings);

    await handlePullRequestOpenedOrEdited(
      createPrPayload() as Parameters<typeof handlePullRequestOpenedOrEdited>[0],
      prisma,
      pubsub,
    );

    expect(prisma.task.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'IN_REVIEW' },
      }),
    );
    expect(pubsub.publish).toHaveBeenCalledWith('taskChanged', expect.anything());
  });

  it('does not auto-transition for draft PRs', async () => {
    const autoReviewSettings = {
      autoCloseOnMerge: true,
      autoInReviewOnPrOpen: true,
    };
    prisma.workspaceSettings.findUnique = vi.fn().mockResolvedValue(autoReviewSettings);
    prisma.workspaceSettings.upsert = vi.fn().mockResolvedValue(autoReviewSettings);

    await handlePullRequestOpenedOrEdited(
      createPrPayload({
        pull_request: { draft: true },
      }) as Parameters<typeof handlePullRequestOpenedOrEdited>[0],
      prisma,
      pubsub,
    );

    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(pubsub.publish).toHaveBeenCalledWith('taskChanged', {
      id: 'task-1',
      status: 'IN_PROGRESS',
    });
  });
});

describe('handlePullRequestClosed', () => {
  let prisma: ReturnType<typeof createMockPrisma>;
  let pubsub: ReturnType<typeof createMockPubsub>;

  beforeEach(() => {
    prisma = createMockPrisma();
    pubsub = createMockPubsub();
  });

  it('sets status to MERGED when merged and auto-closes task', async () => {
    await handlePullRequestClosed(
      createPrPayload({
        action: 'closed',
        pull_request: { merged: true, merged_at: '2026-12-28T01:02:03Z' },
      }) as Parameters<typeof handlePullRequestClosed>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'MERGED', mergedAt: new Date('2026-12-28T01:02:03Z') },
      }),
    );
    expect(prisma.task.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'DONE' } }),
    );
  });

  it('sets status to CLOSED when not merged and does not auto-close', async () => {
    await handlePullRequestClosed(
      createPrPayload({
        action: 'closed',
        pull_request: { merged: false },
      }) as Parameters<typeof handlePullRequestClosed>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'CLOSED', mergedAt: null } }),
    );
    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(pubsub.publish).toHaveBeenCalledWith(
      'taskChanged',
      expect.objectContaining({ id: 'task-1' }),
    );
  });

  it('does not auto-close when other PRs are still open', async () => {
    prisma.pullRequest.count = vi.fn().mockResolvedValue(1);

    await handlePullRequestClosed(
      createPrPayload({
        action: 'closed',
        pull_request: { merged: true },
      }) as Parameters<typeof handlePullRequestClosed>[0],
      prisma,
      pubsub,
    );

    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(pubsub.publish).toHaveBeenCalledWith(
      'taskChanged',
      expect.objectContaining({ id: 'task-1' }),
    );
  });
});

describe('handlePullRequestReopened', () => {
  it('sets PR to OPEN and reverts DONE task to IN_REVIEW', async () => {
    const prisma = createMockPrisma();
    const pubsub = createMockPubsub();
    prisma.task.findUnique = vi.fn().mockResolvedValue({ id: 'task-1', status: 'DONE' });

    await handlePullRequestReopened(
      createPrPayload({ action: 'reopened' }) as Parameters<typeof handlePullRequestReopened>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'OPEN', mergedAt: null } }),
    );
    expect(prisma.task.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'IN_REVIEW' } }),
    );
    expect(pubsub.publish).toHaveBeenCalledWith('taskChanged', expect.anything());
  });

  it('publishes taskChanged even when task is not DONE', async () => {
    const prisma = createMockPrisma();
    const pubsub = createMockPubsub();

    await handlePullRequestReopened(
      createPrPayload({ action: 'reopened' }) as Parameters<typeof handlePullRequestReopened>[0],
      prisma,
      pubsub,
    );

    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(pubsub.publish).toHaveBeenCalledWith('taskChanged', {
      id: 'task-1',
      status: 'IN_PROGRESS',
    });
  });
});

describe('handleReviewSubmitted', () => {
  it('updates review status and publishes taskChanged', async () => {
    const prisma = createMockPrisma();
    const pubsub = createMockPubsub();

    await handleReviewSubmitted(
      {
        action: 'submitted',
        review: { state: 'approved' },
        pull_request: { id: 100 },
        installation: { id: 123 },
      } as Parameters<typeof handleReviewSubmitted>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { reviewStatus: 'APPROVED' } }),
    );
    expect(pubsub.publish).toHaveBeenCalledWith(
      'taskChanged',
      expect.objectContaining({ id: 'task-1' }),
    );
  });

  it('does not publish when review state is unknown', async () => {
    const prisma = createMockPrisma();
    const pubsub = createMockPubsub();

    await handleReviewSubmitted(
      {
        action: 'submitted',
        review: { state: 'dismissed' },
        pull_request: { id: 100 },
        installation: { id: 123 },
      } as Parameters<typeof handleReviewSubmitted>[0],
      prisma,
      pubsub,
    );

    expect(prisma.pullRequest.update).not.toHaveBeenCalled();
    expect(pubsub.publish).not.toHaveBeenCalled();
  });
});

describe('handleInstallationRepositoriesChanged', () => {
  it('adds new repos to repositories list', async () => {
    const installation = {
      id: 'inst-1',
      installationId: 123,
      repositories: ['org/repo-a'],
      observedRepositories: ['org/repo-a'],
    };
    const prisma = createMockPrisma({
      gitHubInstallation: {
        findMany: vi.fn().mockResolvedValue([installation]),
        update: vi.fn(),
      },
    });

    await handleInstallationRepositoriesChanged(
      {
        action: 'added',
        installation: { id: 123 },
        repositories_added: [{ full_name: 'org/repo-b' }],
        repositories_removed: [],
      },
      prisma,
    );

    expect(prisma.gitHubInstallation.update).toHaveBeenCalledWith({
      where: { id: 'inst-1' },
      data: {
        repositories: ['org/repo-a', 'org/repo-b'],
        observedRepositories: ['org/repo-a'],
      },
    });
  });

  it('removes repos and prunes observed list', async () => {
    const installation = {
      id: 'inst-1',
      installationId: 123,
      repositories: ['org/repo-a', 'org/repo-b'],
      observedRepositories: ['org/repo-a', 'org/repo-b'],
    };
    const prisma = createMockPrisma({
      gitHubInstallation: {
        findMany: vi.fn().mockResolvedValue([installation]),
        update: vi.fn(),
      },
    });

    await handleInstallationRepositoriesChanged(
      {
        action: 'removed',
        installation: { id: 123 },
        repositories_added: [],
        repositories_removed: [{ full_name: 'org/repo-b' }],
      },
      prisma,
    );

    expect(prisma.gitHubInstallation.update).toHaveBeenCalledWith({
      where: { id: 'inst-1' },
      data: {
        repositories: ['org/repo-a'],
        observedRepositories: ['org/repo-a'],
      },
    });
  });
});

describe('syncTaskLinkForPullRequestEvent', () => {
  const payload = {
    action: 'edited',
    pull_request: {
      id: 555,
      number: 9,
      title: 'Tidy the inbox',
      body: 'Agent rewrote the body',
      html_url: 'https://github.com/org/repo/pull/9',
      state: 'open',
      merged: false,
      draft: false,
      head: { ref: 'tidy', sha: 'abc' },
      user: { login: 'kylejs-bot' },
    },
    repository: { full_name: 'org/repo' },
    installation: { id: 77 },
  };

  it('syncs the link to the linked task, even when the title names no task', async () => {
    const prisma = createMockPrisma({
      pullRequest: {
        findUnique: vi.fn().mockResolvedValue({ task: { displayId: 'ORCA-12' } }),
      },
    });

    await syncTaskLinkForPullRequestEvent(payload, prisma, 'https://orca.test');

    expect(prisma.pullRequest.findUnique).toHaveBeenCalledWith({
      where: { githubId: 555 },
      select: { task: { select: { displayId: true } } },
    });
    expect(syncPullRequestTaskLink).toHaveBeenCalledWith({
      installationId: 77,
      repository: 'org/repo',
      number: 9,
      displayId: 'ORCA-12',
      publicOrigin: 'https://orca.test',
      knownBody: 'Agent rewrote the body',
    });
  });

  it('does nothing for a PR that is not linked', async () => {
    const prisma = createMockPrisma({
      pullRequest: { findUnique: vi.fn().mockResolvedValue(null) },
    });
    await syncTaskLinkForPullRequestEvent(payload, prisma, 'https://orca.test');
    expect(syncPullRequestTaskLink).not.toHaveBeenCalled();
  });

  it('does nothing for a closed PR', async () => {
    const prisma = createMockPrisma();
    const closed = { ...payload, pull_request: { ...payload.pull_request, state: 'closed' } };
    await syncTaskLinkForPullRequestEvent(closed, prisma, 'https://orca.test');
    expect(prisma.pullRequest.findUnique).not.toHaveBeenCalled();
    expect(syncPullRequestTaskLink).not.toHaveBeenCalled();
  });

  it('does nothing without an installation', async () => {
    const prisma = createMockPrisma();
    const { installation: _installation, ...noInstallation } = payload;
    await syncTaskLinkForPullRequestEvent(noInstallation, prisma, 'https://orca.test');
    expect(syncPullRequestTaskLink).not.toHaveBeenCalled();
  });
});
