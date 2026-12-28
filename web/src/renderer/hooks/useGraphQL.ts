import type { OperationContext, UseQueryState } from 'urql';
import { useQuery, useMutation, useSubscription, useClient } from 'urql';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DECISION_STREAM_READY } from '../graphql/client.js';
import {
  MeDocument,
  NotificationSettingsDocument,
  UpdateNotificationSettingsDocument,
  WorkspaceDocument,
  InitiativeDocument,
  ProjectDocument,
  TaskDocument,
  TaskGraphDocument,
  WorkspaceMembersDocument,
  PendingInvitationsDocument,
  LabelsDocument,
  ApiKeysDocument,
  CreateApiKeyDocument,
  RevokeApiKeyDocument,
  CreateWorkspaceDocument,
  UpdateWorkspaceDocument,
  DeleteWorkspaceDocument,
  CreateInitiativeDocument,
  UpdateInitiativeDocument,
  ArchiveInitiativeDocument,
  CreateProjectDocument,
  UpdateProjectDocument,
  ArchiveProjectDocument,
  CreateTaskDocument,
  UpdateTaskDocument,
  ArchiveTaskDocument,
  AddMemberDocument,
  RemoveMemberDocument,
  UpdateMemberRoleDocument,
  CancelInvitationDocument,
  AcceptInvitationDocument,
  DeclineInvitationDocument,
  CreateLabelDocument,
  UpdateLabelDocument,
  DeleteLabelDocument,
  WorkspaceIntegrationsDocument,
  GitHubAppInstallUrlDocument,
  GitHubOAuthUrlDocument,
  CompleteGitHubInstallationDocument,
  RemoveGitHubInstallationDocument,
  UpdateObservedRepositoriesDocument,
  UpdateWorkspaceSettingsDocument,
  LinkPullRequestDocument,
  UnlinkPullRequestDocument,
  CreateTaskRelationshipDocument,
  RemoveTaskRelationshipDocument,
  InitiativeChangedDocument,
  ProjectChangedDocument,
  TaskChangedDocument,
  TaskDeletedDocument,
  TaskActivityDocument,
  ProjectActivityDocument,
  InitiativeActivityDocument,
  MyDecisionsDocument,
  HomeNeedCountDocument,
  WorkspaceDecisionsDocument,
  DecisionDocument,
  AnswerDecisionDocument,
  CancelDecisionDocument,
  ReopenDecisionDocument,
  UndoDecisionDocument,
  DecisionQueueDocument,
  AcknowledgeDecisionDocument,
  MyDecisionChangedDocument,
  DecisionStatus,
  TaskCommentsDocument,
  ProjectCommentsDocument,
  DecisionCommentsDocument,
  AddCommentDocument,
} from '../graphql/__generated__/generated.js';
import type {
  CreateTaskRelationshipInput,
  LinkPullRequestInput,
  UpdateWorkspaceSettingsInput,
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  CreateInitiativeInput,
  UpdateInitiativeInput,
  CreateProjectInput,
  UpdateProjectInput,
  CreateTaskInput,
  UpdateTaskInput,
  CreateLabelInput,
  UpdateLabelInput,
  AddMemberInput,
  UpdateMemberRoleInput,
  CreateApiKeyInput,
  AnswerDecisionInput,
  UndoDecisionInput,
} from '../graphql/__generated__/generated.js';

// Query hooks

export function useMe() {
  const [result, reexecute] = useQuery({ query: MeDocument });
  return { ...result, refetch: reexecute };
}

export function useNotificationSettings() {
  const [result, reexecute] = useQuery({ query: NotificationSettingsDocument });
  return { ...result, refetch: reexecute };
}

export function useWorkspaceBySlug(slug: string) {
  const [result, reexecute] = useQuery({
    query: WorkspaceDocument,
    variables: { slug },
    pause: !slug,
  });
  return { ...result, refetch: reexecute };
}

export function useInitiative(id: string) {
  const [result, reexecute] = useQuery({
    query: InitiativeDocument,
    variables: { id },
    pause: !id,
  });
  return { ...result, refetch: reexecute };
}

export function useProject(id: string) {
  const [result, reexecute] = useQuery({
    query: ProjectDocument,
    variables: { id },
    pause: !id,
  });
  return { ...result, refetch: reexecute };
}

export function useTask(id: string) {
  const [result, reexecute] = useQuery({
    query: TaskDocument,
    variables: { id },
    pause: !id,
  });
  return { ...result, refetch: reexecute };
}

export function useTaskGraph(taskId: string, depth: number) {
  const [result, reexecute] = useQuery({
    query: TaskGraphDocument,
    variables: { taskId, depth },
    pause: !taskId,
  });
  return { ...result, refetch: reexecute };
}

export function useWorkspaceMembers(slug: string) {
  const [result, reexecute] = useQuery({
    query: WorkspaceMembersDocument,
    variables: { slug },
    pause: !slug,
  });
  return { ...result, refetch: reexecute };
}

export function usePendingInvitations() {
  const [result, reexecute] = useQuery({ query: PendingInvitationsDocument });
  useEffect(() => {
    const interval = setInterval(() => {
      reexecute({ requestPolicy: 'network-only' });
    }, 60_000);
    return () => clearInterval(interval);
  }, [reexecute]);
  return { ...result, refetch: reexecute };
}

export function useTaskActivity(taskId: string, first = 20, after?: string | null) {
  const [result, reexecute] = useQuery({
    query: TaskActivityDocument,
    variables: { taskId, first, after: after ?? undefined },
    pause: !taskId,
  });
  return { ...result, refetch: reexecute };
}

export function useProjectActivity(projectId: string, first = 20, after?: string | null) {
  const [result, reexecute] = useQuery({
    query: ProjectActivityDocument,
    variables: { projectId, first, after: after ?? undefined },
    pause: !projectId,
  });
  return { ...result, refetch: reexecute };
}

export function useInitiativeActivity(initiativeId: string, first = 20, after?: string | null) {
  const [result, reexecute] = useQuery({
    query: InitiativeActivityDocument,
    variables: { initiativeId, first, after: after ?? undefined },
    pause: !initiativeId,
  });
  return { ...result, refetch: reexecute };
}

export function useLabels(workspaceId: string) {
  const [result, reexecute] = useQuery({
    query: LabelsDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
  return { ...result, refetch: reexecute };
}

/**
 * Open decisions waiting on the signed-in user, across workspaces. Decision
 * events update the cache, and returning to the window refetches as a fallback.
 */
export function useMyOpenDecisions(pause = false) {
  const [result, reexecute] = useQuery({
    query: MyDecisionsDocument,
    variables: { status: DecisionStatus.Open },
    pause,
    requestPolicy: 'cache-and-network',
  });
  useDecisionQueryRefresh(result, reexecute, pause);
  return { ...result, refetch: reexecute };
}

export function useHomeNeedCount() {
  const [result, reexecute] = useQuery({
    query: HomeNeedCountDocument,
    requestPolicy: 'cache-and-network',
  });
  useDecisionQueryRefresh(result, reexecute);
  return result.error ? undefined : result.data?.home.needsYou.totalCount;
}

export function useDecisionQueue() {
  const [result, reexecute] = useQuery({
    query: DecisionQueueDocument,
    requestPolicy: 'cache-and-network',
  });
  useDecisionQueryRefresh(result, reexecute);
  const errors = result.error?.graphQLErrors;
  const unsupported =
    !result.data &&
    !!errors?.length &&
    errors.every(
      ({ path, message }) =>
        !path &&
        /^Unknown argument "includeFullDecisionQueue" on field "Query.home"\./.test(message),
    );
  const [legacyBackend, setLegacyBackend] = useState(false);
  useLayoutEffect(() => {
    if (unsupported || result.data) setLegacyBackend(unsupported);
  }, [unsupported, result.data]);
  const useLegacy = !result.data && (unsupported || legacyBackend);
  const legacy = useMyOpenDecisions(!useLegacy);
  if (useLegacy) {
    const items = legacy.data?.myDecisions
      .map((decision) => ({ decision, blockedTaskCount: decision.blockedTasks.length }))
      .sort(
        (a, b) =>
          b.blockedTaskCount - a.blockedTaskCount ||
          a.decision.createdAt.localeCompare(b.decision.createdAt) ||
          a.decision.id.localeCompare(b.decision.id),
      );
    return { items, error: legacy.error, refetch: legacy.refetch };
  }
  return { items: result.data?.home.needsYou.items, error: result.error, refetch: reexecute };
}

function useDecisionQueryRefresh(
  result: Pick<UseQueryState, 'fetching' | 'stale' | 'error'>,
  reexecute: (context?: Partial<OperationContext>) => void,
  pause = false,
) {
  const [readiness, setReadiness] = useState(0);
  const catchUp = useRef({ generation: 0, retryDelay: 0 });
  useLayoutEffect(() => {
    if (pause) return;
    const refetch = () => reexecute({ requestPolicy: 'network-only' });
    const markReady = () => setReadiness((previous) => previous + 1);
    window.addEventListener('focus', refetch);
    window.addEventListener(DECISION_STREAM_READY, markReady);
    return () => {
      window.removeEventListener('focus', refetch);
      window.removeEventListener(DECISION_STREAM_READY, markReady);
    };
  }, [pause, reexecute]);
  useEffect(() => {
    if (pause) return;
    // urql deduplicates an in-flight query. Let that response finish, then make
    // a new request even if readiness arrived before the cache had any data.
    if (result.fetching || (result.stale && !result.error)) return;
    const attempt = catchUp.current;
    if (attempt.generation !== readiness) {
      catchUp.current = { generation: readiness, retryDelay: 250 };
      reexecute({ requestPolicy: 'network-only' });
      return;
    }
    if (attempt.retryDelay === 0) return;

    const status = result.error?.response?.status ?? 0;
    const retryableStatus = status >= 500 || status === 408 || status === 429;
    if (retryableStatus || (status < 400 && result.error?.networkError)) {
      const retry = window.setTimeout(() => {
        attempt.retryDelay = Math.min(attempt.retryDelay * 2, 30_000);
        reexecute({ requestPolicy: 'network-only' });
      }, attempt.retryDelay);
      return () => window.clearTimeout(retry);
    }
    // A later transient failure in this connection still needs a retry.
    attempt.retryDelay = 250;
  }, [pause, readiness, result.fetching, result.stale, result.error, reexecute]);
}

/** A workspace's decisions, newest first: at most `first` of them (200 by default). */
export function useWorkspaceDecisions(workspaceId: string, status?: DecisionStatus, first = 200) {
  const [result, reexecute] = useQuery({
    query: WorkspaceDecisionsDocument,
    variables: { workspaceId, status, first },
    pause: !workspaceId,
  });
  return { ...result, refetch: reexecute };
}

/** A decision by its ID or display ID (such as ORCA-D3). */
export function useDecision(id: string) {
  const [result, reexecute] = useQuery({
    query: DecisionDocument,
    variables: { id },
    pause: !id,
  });
  return { ...result, refetch: reexecute };
}

// Mutation hooks

export function useCreateWorkspace() {
  const [result, executeMutation] = useMutation(CreateWorkspaceDocument);
  const createWorkspace = useCallback(
    (input: CreateWorkspaceInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createWorkspace };
}

export function useUpdateWorkspace() {
  const [result, executeMutation] = useMutation(UpdateWorkspaceDocument);
  const updateWorkspace = useCallback(
    (id: string, input: UpdateWorkspaceInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, updateWorkspace };
}

export function useDeleteWorkspace() {
  const [result, executeMutation] = useMutation(DeleteWorkspaceDocument);
  const deleteWorkspace = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, deleteWorkspace };
}

export function useCreateInitiative() {
  const [result, executeMutation] = useMutation(CreateInitiativeDocument);
  const createInitiative = useCallback(
    (input: CreateInitiativeInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createInitiative };
}

export function useUpdateInitiative() {
  const [result, executeMutation] = useMutation(UpdateInitiativeDocument);
  const updateInitiative = useCallback(
    (id: string, input: UpdateInitiativeInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, updateInitiative };
}

export function useArchiveInitiative() {
  const [result, executeMutation] = useMutation(ArchiveInitiativeDocument);
  const archiveInitiative = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, archiveInitiative };
}

export function useCreateProject() {
  const [result, executeMutation] = useMutation(CreateProjectDocument);
  const createProject = useCallback(
    (input: CreateProjectInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createProject };
}

export function useUpdateProject() {
  const [result, executeMutation] = useMutation(UpdateProjectDocument);
  const updateProject = useCallback(
    (id: string, input: UpdateProjectInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, updateProject };
}

export function useArchiveProject() {
  const [result, executeMutation] = useMutation(ArchiveProjectDocument);
  const archiveProject = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, archiveProject };
}

export function useCreateTask() {
  const [result, executeMutation] = useMutation(CreateTaskDocument);
  const createTask = useCallback(
    (input: CreateTaskInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createTask };
}

export function useUpdateTask() {
  const [result, executeMutation] = useMutation(UpdateTaskDocument);
  const updateTask = useCallback(
    (id: string, input: UpdateTaskInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, updateTask };
}

export function useArchiveTask() {
  const [result, executeMutation] = useMutation(ArchiveTaskDocument);
  const archiveTask = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, archiveTask };
}

export function useAddMember() {
  const [result, executeMutation] = useMutation(AddMemberDocument);
  const addMember = useCallback(
    (input: AddMemberInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, addMember };
}

export function useRemoveMember() {
  const [result, executeMutation] = useMutation(RemoveMemberDocument);
  const removeMember = useCallback(
    (workspaceId: string, userId: string) => executeMutation({ workspaceId, userId }),
    [executeMutation],
  );
  return { ...result, removeMember };
}

export function useUpdateMemberRole() {
  const [result, executeMutation] = useMutation(UpdateMemberRoleDocument);
  const updateMemberRole = useCallback(
    (input: UpdateMemberRoleInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, updateMemberRole };
}

export function useCancelInvitation() {
  const [result, executeMutation] = useMutation(CancelInvitationDocument);
  const cancelInvitation = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, cancelInvitation };
}

export function useAcceptInvitation() {
  const [result, executeMutation] = useMutation(AcceptInvitationDocument);
  const acceptInvitation = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, acceptInvitation };
}

export function useDeclineInvitation() {
  const [result, executeMutation] = useMutation(DeclineInvitationDocument);
  const declineInvitation = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, declineInvitation };
}

export function useCreateLabel() {
  const [result, executeMutation] = useMutation(CreateLabelDocument);
  const createLabel = useCallback(
    (input: CreateLabelInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createLabel };
}

export function useUpdateLabel() {
  const [result, executeMutation] = useMutation(UpdateLabelDocument);
  const updateLabel = useCallback(
    (id: string, input: UpdateLabelInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, updateLabel };
}

export function useDeleteLabel() {
  const [result, executeMutation] = useMutation(DeleteLabelDocument);
  const deleteLabel = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, deleteLabel };
}

// API key hooks

export function useApiKeys(workspaceId: string) {
  const [result, reexecute] = useQuery({
    query: ApiKeysDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
  return { ...result, refetch: reexecute };
}

/**
 * Runs the mutation through the client rather than `useMutation`, which would
 * keep the result, and so the one-time plaintext key, in hook state for as
 * long as the component stays mounted. The caller decides how long to hold it.
 */
export function useCreateApiKey() {
  const client = useClient();
  const [fetching, setFetching] = useState(false);
  const createApiKey = useCallback(
    async (input: CreateApiKeyInput) => {
      setFetching(true);
      try {
        return await client.mutation(CreateApiKeyDocument, { input }).toPromise();
      } finally {
        setFetching(false);
      }
    },
    [client],
  );
  return { fetching, createApiKey };
}

export function useRevokeApiKey() {
  const [result, executeMutation] = useMutation(RevokeApiKeyDocument);
  const revokeApiKey = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, revokeApiKey };
}

// Integrations hooks

export function useWorkspaceIntegrations(slug: string) {
  const [result, reexecute] = useQuery({
    query: WorkspaceIntegrationsDocument,
    variables: { slug },
    pause: !slug,
  });
  return { ...result, refetch: reexecute };
}

export function useGitHubAppInstallUrl(workspaceId: string) {
  const [result, reexecute] = useQuery({
    query: GitHubAppInstallUrlDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
  return { ...result, refetch: reexecute };
}

export function useGitHubOAuthUrl(workspaceId: string) {
  const [result, reexecute] = useQuery({
    query: GitHubOAuthUrlDocument,
    variables: { workspaceId },
    pause: !workspaceId,
    requestPolicy: 'network-only',
  });
  return { ...result, refetch: reexecute };
}

export function useCompleteGitHubInstallation() {
  const [result, executeMutation] = useMutation(CompleteGitHubInstallationDocument);
  const completeGitHubInstallation = useCallback(
    (workspaceId: string, installationId: number) =>
      executeMutation({ workspaceId, installationId }),
    [executeMutation],
  );
  return { ...result, completeGitHubInstallation };
}

export function useRemoveGitHubInstallation() {
  const [result, executeMutation] = useMutation(RemoveGitHubInstallationDocument);
  const removeGitHubInstallation = useCallback(
    (workspaceId: string) => executeMutation({ workspaceId }),
    [executeMutation],
  );
  return { ...result, removeGitHubInstallation };
}

export function useUpdateObservedRepositories() {
  const [result, executeMutation] = useMutation(UpdateObservedRepositoriesDocument);
  const updateObservedRepositories = useCallback(
    (workspaceId: string, repositories: string[]) => executeMutation({ workspaceId, repositories }),
    [executeMutation],
  );
  return { ...result, updateObservedRepositories };
}

export function useUpdateWorkspaceSettings() {
  const [result, executeMutation] = useMutation(UpdateWorkspaceSettingsDocument);
  const updateWorkspaceSettings = useCallback(
    (workspaceId: string, input: UpdateWorkspaceSettingsInput) =>
      executeMutation({ workspaceId, input }),
    [executeMutation],
  );
  return { ...result, updateWorkspaceSettings };
}

export function useUpdateNotificationSettings() {
  const [result, executeMutation] = useMutation(UpdateNotificationSettingsDocument);
  const updateNotificationSettings = useCallback(
    (notifyByEmail: boolean) => executeMutation({ input: { notifyByEmail } }),
    [executeMutation],
  );
  return { ...result, updateNotificationSettings };
}

export function useLinkPullRequest() {
  const [result, executeMutation] = useMutation(LinkPullRequestDocument);
  const linkPullRequest = useCallback(
    (input: LinkPullRequestInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, linkPullRequest };
}

export function useUnlinkPullRequest() {
  const [result, executeMutation] = useMutation(UnlinkPullRequestDocument);
  const unlinkPullRequest = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, unlinkPullRequest };
}

export function useCreateTaskRelationship() {
  const [result, executeMutation] = useMutation(CreateTaskRelationshipDocument);
  const createTaskRelationship = useCallback(
    (input: CreateTaskRelationshipInput) => executeMutation({ input }),
    [executeMutation],
  );
  return { ...result, createTaskRelationship };
}

export function useRemoveTaskRelationship() {
  const [result, executeMutation] = useMutation(RemoveTaskRelationshipDocument);
  const removeTaskRelationship = useCallback(
    (id: string) => executeMutation({ id }),
    [executeMutation],
  );
  return { ...result, removeTaskRelationship };
}

export function useAnswerDecision() {
  const [result, executeMutation] = useMutation(AnswerDecisionDocument);
  const answerDecision = useCallback(
    (id: string, input: AnswerDecisionInput) => executeMutation({ id, input }),
    [executeMutation],
  );
  return { ...result, answerDecision };
}

export function useCancelDecision() {
  const [result, executeMutation] = useMutation(CancelDecisionDocument);
  const cancelDecision = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, cancelDecision };
}

export function useReopenDecision() {
  const [result, executeMutation] = useMutation(ReopenDecisionDocument);
  const reopenDecision = useCallback((id: string) => executeMutation({ id }), [executeMutation]);
  return { ...result, reopenDecision };
}

export function useUndoDecision() {
  const [result, executeMutation] = useMutation(UndoDecisionDocument);
  const undoDecision = useCallback(
    (id: string, undo: UndoDecisionInput) => executeMutation({ id, undo }),
    [executeMutation],
  );
  return { ...result, undoDecision };
}

export function useAcknowledgeDecision() {
  const [result, executeMutation] = useMutation(AcknowledgeDecisionDocument);
  const acknowledgeDecision = useCallback(
    (id: string) => executeMutation({ id }),
    [executeMutation],
  );
  return { ...result, acknowledgeDecision };
}

/** What a comment is on: exactly one task, project or decision. */
export type CommentSubject =
  { kind: 'task'; id: string } | { kind: 'project'; id: string } | { kind: 'decision'; id: string };

/** How many comments a page shows: the newest ones, up to the server's limit. */
export const COMMENTS_SHOWN = 200;

/** Comments on one subject, newest first, as the server returns them. */
export function useComments(subject: CommentSubject) {
  const variables = { id: subject.id, first: COMMENTS_SHOWN };
  const [task] = useQuery({
    query: TaskCommentsDocument,
    variables,
    pause: subject.kind !== 'task',
  });
  const [project] = useQuery({
    query: ProjectCommentsDocument,
    variables,
    pause: subject.kind !== 'project',
  });
  const [decision] = useQuery({
    query: DecisionCommentsDocument,
    variables,
    pause: subject.kind !== 'decision',
  });
  const result = subject.kind === 'task' ? task : subject.kind === 'project' ? project : decision;
  const owner =
    subject.kind === 'task'
      ? task.data?.task
      : subject.kind === 'project'
        ? project.data?.project
        : decision.data?.decision;
  return { comments: owner?.comments ?? [], fetching: result.fetching, error: result.error };
}

export function useAddComment() {
  const [result, executeMutation] = useMutation(AddCommentDocument);
  const addComment = useCallback(
    (subject: CommentSubject, body: string, uploadIds?: string[]) =>
      executeMutation({
        input: {
          body,
          uploadIds,
          taskId: subject.kind === 'task' ? subject.id : undefined,
          projectId: subject.kind === 'project' ? subject.id : undefined,
          decisionId: subject.kind === 'decision' ? subject.id : undefined,
        },
      }),
    [executeMutation],
  );
  return { ...result, addComment };
}

// Subscription hooks — Graphcache handles cache updates automatically

export function useInitiativeSubscription(workspaceId: string) {
  useSubscription({
    query: InitiativeChangedDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
}

export function useProjectSubscription(workspaceId: string) {
  useSubscription({
    query: ProjectChangedDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
}

/** Removes tasks deleted on the server (by the public API's purge) from the cache. */
export function useTaskDeletedSubscription(workspaceId: string) {
  useSubscription({
    query: TaskDeletedDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
}

export function useTaskSubscription(workspaceId: string) {
  return useSubscription({
    query: TaskChangedDocument,
    variables: { workspaceId },
    pause: !workspaceId,
  });
}

export function useDecisionSubscription() {
  useSubscription({ query: MyDecisionChangedDocument });
}
