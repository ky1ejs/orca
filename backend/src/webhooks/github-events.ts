import {
  PullRequestStatus,
  ReviewStatus,
  TaskStatus,
  type Prisma,
  type PrismaClient,
} from '../__generated__/prisma/client.js';
import { writeChanges, type EmitChange } from '../changes.js';
import type { PubSubLike } from '../context.js';
import { extractDisplayIds } from './display-id-parser.js';
import { fetchCombinedCheckStatus, getInstallationAccessToken } from './github-api.js';
import { getWorkspaceSettings } from './workspace-settings.js';
import { recordAuditEvent } from '../audit/record-event.js';
import { markPullRequestsChanged } from '../schema/pull-requests-changed.js';
import { syncPullRequestTaskLink } from './pr-task-link.js';

interface PullRequestPayload {
  action: string;
  pull_request: {
    id: number;
    number: number;
    title: string;
    body?: string | null;
    html_url: string;
    state: string;
    merged: boolean;
    merged_at?: string | null;
    draft: boolean;
    head: { ref: string; sha: string };
    user: { login: string };
  };
  repository: { full_name: string };
  installation?: { id: number };
}

interface CheckEventPayload {
  action: string;
  check_run?: {
    head_sha: string;
    pull_requests: Array<{ number: number }>;
  };
  check_suite?: {
    head_sha: string;
    pull_requests: Array<{ number: number }>;
  };
  repository: { full_name: string };
  installation?: { id: number };
}

interface ReviewPayload {
  action: string;
  review: { state: string };
  pull_request: { id: number };
  installation?: { id: number };
}

interface InstallationPayload {
  action: string;
  installation: {
    id: number;
    account: { login: string; type: string };
  };
  repositories?: Array<{ full_name: string }>;
}

interface InstallationRepositoriesPayload {
  action: 'added' | 'removed';
  installation: { id: number };
  repositories_added: Array<{ full_name: string }>;
  repositories_removed: Array<{ full_name: string }>;
}

/** Announces a task whose pull requests changed in this transaction. */
async function emitTaskChanged(
  tx: Prisma.TransactionClient,
  emit: EmitChange,
  taskId: string,
): Promise<void> {
  const task = await tx.task.findUnique({ where: { id: taskId } });
  if (task) emit('taskChanged', task);
}

async function resolveTasksByDisplayIds(
  prisma: PrismaClient,
  workspaceId: string,
  slug: string,
  text: string,
) {
  const ids = extractDisplayIds(text);
  if (ids.length === 0) return [];

  const upperSlug = slug.toUpperCase();
  const matchingIds = ids.filter((id) => id.slug === upperSlug);
  if (matchingIds.length === 0) return [];

  const displayIds = matchingIds.map((id) => `${id.slug}-${id.number}`);
  return prisma.task.findMany({
    where: { displayId: { in: displayIds }, workspaceId },
  });
}

export async function getWorkspacesFromInstallation(
  prisma: PrismaClient,
  installationId: number,
  repositoryFullName: string,
) {
  const installations = await prisma.gitHubInstallation.findMany({
    where: { installationId },
    select: {
      workspaceId: true,
      observedRepositories: true,
      workspace: { select: { slug: true } },
    },
  });

  return installations
    .filter((inst) => inst.observedRepositories.includes(repositoryFullName))
    .map((inst) => ({ workspaceId: inst.workspaceId, slug: inst.workspace.slug }));
}

export async function handlePullRequestOpenedOrEdited(
  payload: PullRequestPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const installationId = payload.installation?.id;
  if (!installationId) return;

  const workspaces = await getWorkspacesFromInstallation(
    prisma,
    installationId,
    payload.repository.full_name,
  );
  if (workspaces.length === 0) return;

  const pr = payload.pull_request;
  // The PR row has one task, so when it names several the last one keeps it.
  const previous = await prisma.pullRequest.findUnique({
    where: { githubId: pr.id },
    select: { taskId: true },
  });
  let linkedTaskId: string | undefined;

  for (const { workspaceId, slug } of workspaces) {
    const searchText = `${pr.title} ${pr.head.ref}`;
    const tasks = await resolveTasksByDisplayIds(prisma, workspaceId, slug, searchText);
    if (tasks.length === 0) continue;

    const settings = await getWorkspaceSettings(prisma, workspaceId);

    for (const task of tasks) {
      const moveToReview =
        settings.autoInReviewOnPrOpen &&
        !pr.draft &&
        task.status !== TaskStatus.IN_REVIEW &&
        task.status !== TaskStatus.DONE &&
        task.status !== TaskStatus.CANCELLED;
      await writeChanges({ prisma, pubsub }, async (tx, emit) => {
        await tx.pullRequest.upsert({
          where: { githubId: pr.id },
          create: {
            githubId: pr.id,
            number: pr.number,
            title: pr.title,
            url: pr.html_url,
            status: PullRequestStatus.OPEN,
            repository: payload.repository.full_name,
            headBranch: pr.head.ref,
            headSha: pr.head.sha,
            author: pr.user.login,
            draft: pr.draft,
            taskId: task.id,
            workspaceId,
          },
          update: {
            title: pr.title,
            headBranch: pr.head.ref,
            headSha: pr.head.sha,
            draft: pr.draft,
            taskId: task.id,
          },
        });
        emit(
          'taskChanged',
          moveToReview
            ? await tx.task.update({
                where: { id: task.id },
                data: { status: TaskStatus.IN_REVIEW },
              })
            : task,
        );
      });
      linkedTaskId = task.id;
      if (moveToReview) {
        recordAuditEvent(prisma, {
          entityType: 'TASK',
          entityId: task.id,
          action: 'UPDATED',
          actorType: 'SYSTEM',
          workspaceId,
          changes: [{ field: 'status', oldValue: task.status, newValue: 'IN_REVIEW' }],
        });
      }
    }
  }

  if (linkedTaskId && linkedTaskId !== previous?.taskId) {
    await markPullRequestsChanged(prisma, [linkedTaskId, previous?.taskId]);
  }
}

export async function handlePullRequestClosed(
  payload: PullRequestPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const pr = payload.pull_request;
  const prRecord = await prisma.pullRequest.findUnique({ where: { githubId: pr.id } });
  if (!prRecord) return;

  const settings = pr.merged ? await getWorkspaceSettings(prisma, prRecord.workspaceId) : null;
  const closedFrom = await writeChanges({ prisma, pubsub }, async (tx, emit) => {
    await tx.pullRequest.update({
      where: { githubId: pr.id },
      data: pr.merged
        ? {
            status: PullRequestStatus.MERGED,
            mergedAt: pr.merged_at ? new Date(pr.merged_at) : (prRecord.mergedAt ?? new Date()),
          }
        : { status: PullRequestStatus.CLOSED, mergedAt: null },
    });
    const task = await tx.task.findUnique({ where: { id: prRecord.taskId } });
    if (!task) return null;
    const closeTask =
      settings?.autoCloseOnMerge &&
      task.status !== TaskStatus.DONE &&
      task.status !== TaskStatus.CANCELLED &&
      (await tx.pullRequest.count({
        where: { taskId: prRecord.taskId, status: PullRequestStatus.OPEN },
      })) === 0;
    if (!closeTask) {
      emit('taskChanged', task);
      return null;
    }
    emit(
      'taskChanged',
      await tx.task.update({ where: { id: task.id }, data: { status: TaskStatus.DONE } }),
    );
    return task.status;
  });
  if (closedFrom) {
    recordAuditEvent(prisma, {
      entityType: 'TASK',
      entityId: prRecord.taskId,
      action: 'UPDATED',
      actorType: 'SYSTEM',
      workspaceId: prRecord.workspaceId,
      changes: [{ field: 'status', oldValue: closedFrom, newValue: 'DONE' }],
    });
  }
}

export async function handlePullRequestReopened(
  payload: PullRequestPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const pr = payload.pull_request;
  const prRecord = await prisma.pullRequest.findUnique({ where: { githubId: pr.id } });
  if (!prRecord) return;

  const settings = await getWorkspaceSettings(prisma, prRecord.workspaceId);
  const reopened = await writeChanges({ prisma, pubsub }, async (tx, emit) => {
    await tx.pullRequest.update({
      where: { githubId: pr.id },
      data: { status: PullRequestStatus.OPEN, mergedAt: null },
    });
    const task = await tx.task.findUnique({ where: { id: prRecord.taskId } });
    if (!task) return false;
    if (task.status !== TaskStatus.DONE || !settings.autoCloseOnMerge) {
      emit('taskChanged', task);
      return false;
    }
    emit(
      'taskChanged',
      await tx.task.update({ where: { id: task.id }, data: { status: TaskStatus.IN_REVIEW } }),
    );
    return true;
  });
  if (reopened) {
    recordAuditEvent(prisma, {
      entityType: 'TASK',
      entityId: prRecord.taskId,
      action: 'UPDATED',
      actorType: 'SYSTEM',
      workspaceId: prRecord.workspaceId,
      changes: [{ field: 'status', oldValue: 'DONE', newValue: 'IN_REVIEW' }],
    });
  }
}

export async function handleReviewSubmitted(
  payload: ReviewPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const prRecord = await prisma.pullRequest.findUnique({
    where: { githubId: payload.pull_request.id },
  });
  if (!prRecord) return;

  const reviewState = payload.review.state.toUpperCase();
  const statusMap: Record<string, ReviewStatus> = {
    APPROVED: ReviewStatus.APPROVED,
    CHANGES_REQUESTED: ReviewStatus.CHANGES_REQUESTED,
    COMMENTED: ReviewStatus.COMMENTED,
  };

  const reviewStatus = statusMap[reviewState];
  if (reviewStatus) {
    await writeChanges({ prisma, pubsub }, async (tx, emit) => {
      await tx.pullRequest.update({
        where: { githubId: payload.pull_request.id },
        data: { reviewStatus },
      });
      await emitTaskChanged(tx, emit, prRecord.taskId);
    });
  }
}

export async function handlePullRequestSynchronize(
  payload: PullRequestPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const pr = payload.pull_request;
  const prRecord = await prisma.pullRequest.findUnique({ where: { githubId: pr.id } });
  if (!prRecord) return;

  await writeChanges({ prisma, pubsub }, async (tx, emit) => {
    await tx.pullRequest.update({
      where: { githubId: pr.id },
      data: { headSha: pr.head.sha, checkStatus: null },
    });
    await emitTaskChanged(tx, emit, prRecord.taskId);
  });
}

export async function handleCheckEvent(
  payload: CheckEventPayload,
  prisma: PrismaClient,
  pubsub: PubSubLike,
) {
  const installationId = payload.installation?.id;
  if (!installationId) return;

  const inner = payload.check_run ?? payload.check_suite;
  if (!inner) return;

  let token: string | undefined;
  try {
    token = await getInstallationAccessToken(installationId);
  } catch {
    // Fall back to unauthenticated access
  }

  const repository = payload.repository.full_name;
  const prNumbers = inner.pull_requests.map((p) => p.number);
  const prSelect = { id: true, repository: true, headSha: true, taskId: true } as const;

  let prs = await prisma.pullRequest.findMany({
    where: { repository, number: { in: prNumbers } },
    select: prSelect,
  });

  // Fallback: match by headSha
  if (prs.length === 0) {
    prs = await prisma.pullRequest.findMany({
      where: { repository, headSha: inner.head_sha },
      select: prSelect,
    });
  }

  if (prs.length === 0) return;

  // Fetch check status for all PRs in parallel
  const prsWithSha = prs.filter((pr) => pr.headSha);
  const results = await Promise.all(
    prsWithSha.map(async (pr) => {
      const [owner, repo] = pr.repository.split('/');
      const checkStatus = await fetchCombinedCheckStatus(owner, repo, pr.headSha!, token);
      return { id: pr.id, taskId: pr.taskId, checkStatus };
    }),
  );

  await writeChanges({ prisma, pubsub }, async (tx, emit) => {
    for (const r of results) {
      await tx.pullRequest.update({ where: { id: r.id }, data: { checkStatus: r.checkStatus } });
    }
    for (const taskId of new Set(results.map((r) => r.taskId))) {
      await emitTaskChanged(tx, emit, taskId);
    }
  });
}

export async function handleInstallationCreated(
  payload: InstallationPayload,
  prisma: PrismaClient,
) {
  const repos = payload.repositories?.map((r) => r.full_name) ?? [];

  await prisma.gitHubInstallation.updateMany({
    where: { installationId: payload.installation.id },
    data: {
      accountLogin: payload.installation.account.login,
      accountType: payload.installation.account.type,
      repositories: repos,
    },
  });
}

export async function handleInstallationDeleted(
  payload: InstallationPayload,
  prisma: PrismaClient,
) {
  await prisma.gitHubInstallation.deleteMany({
    where: { installationId: payload.installation.id },
  });
}

export async function handleInstallationRepositoriesChanged(
  payload: InstallationRepositoriesPayload,
  prisma: PrismaClient,
) {
  const installations = await prisma.gitHubInstallation.findMany({
    where: { installationId: payload.installation.id },
  });

  for (const installation of installations) {
    let repos = [...installation.repositories];
    let observed = [...installation.observedRepositories];

    if (payload.action === 'added') {
      const newRepos = payload.repositories_added.map((r) => r.full_name);
      repos = [...new Set([...repos, ...newRepos])];
    } else if (payload.action === 'removed') {
      const removedRepos = new Set(payload.repositories_removed.map((r) => r.full_name));
      repos = repos.filter((r) => !removedRepos.has(r));
      observed = observed.filter((r) => !removedRepos.has(r));
    }

    await prisma.gitHubInstallation.update({
      where: { id: installation.id },
      data: { repositories: repos, observedRepositories: observed },
    });
  }
}

/**
 * After a PR event, puts the link to the PR's task back at the top of its
 * body if it is missing, moved or stale. Runs for every linked PR, including
 * ones linked by hand, whose title may not name the task. Orca's own edit
 * fires `pull_request.edited` too; that event finds the body already right
 * and makes no GitHub request, so it cannot loop.
 */
export async function syncTaskLinkForPullRequestEvent(
  payload: PullRequestPayload,
  prisma: PrismaClient,
  publicOrigin: string,
) {
  const installationId = payload.installation?.id;
  const pr = payload.pull_request;
  if (!installationId || pr.state !== 'open') return;

  const prRecord = await prisma.pullRequest.findUnique({
    where: { githubId: pr.id },
    select: { task: { select: { displayId: true } } },
  });
  if (!prRecord) return;

  await syncPullRequestTaskLink({
    installationId,
    repository: payload.repository.full_name,
    number: pr.number,
    displayId: prRecord.task.displayId,
    publicOrigin,
    knownBody: pr.body ?? null,
  });
}
