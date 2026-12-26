import { createBatchUploader } from '../../graphql/uploads.js';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { SessionStatus, isActiveSessionStatus } from '../../../shared/session-status.js';
import { useSetTaskHeaderControls } from './TaskHeaderContext.js';
import {
  useTask,
  useUpdateTask,
  useArchiveTask,
  useWorkspaceMembers,
} from '../../hooks/useGraphQL.js';
import { useNavigation, useNameCurrentPage } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { useProjectDirectory } from '../../hooks/useProjectDirectory.js';
import { usePlatform } from '../../platform/usePlatform.js';
import type { TerminalSessionInfo } from '../../hooks/useTerminalSessions.js';
import { TaskStatus } from '../../graphql/__generated__/generated.js';
import type { TaskQuery, WorkspaceMembersQuery } from '../../graphql/__generated__/generated.js';
import { isTerminalStatus } from '../../utils/task-status.js';
import { TaskDetailSkeleton } from '../layout/Skeleton.js';
import { PullRequestList } from './PullRequestList.js';
import { TaskRelationshipList } from './TaskRelationshipList.js';
import { TaskSubTaskList } from './TaskSubTaskList.js';
import { TaskParentLink } from './TaskParentLink.js';
import { TaskActivityFeed } from '../activity/TaskActivityFeed.js';
import { CommentsSection } from '../comments/CommentsSection.js';
import { TaskDetailHeader } from './TaskDetailHeader.js';
import { TaskDetailDescription } from './TaskDetailDescription.js';
import { TaskDetailSidebar } from './TaskDetailSidebar.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { TaskAttachments } from './TaskAttachments.js';
import { TaskDecisionList } from '../decisions/TaskDecisionList.js';
import { BlockedTag } from './BlockedTag.js';
import { StatusChip } from './StatusChip.js';
import { PriorityChip } from './PriorityChip.js';
import { ProjectChip } from './ProjectChip.js';
import { AssigneeChip } from './AssigneeChip.js';
import { TaskDetailTabs, panelId, tabId, type TaskDetailTab } from './TaskDetailTabs.js';
import { TaskGraphView } from './graph/TaskGraphView.js';

type TaskPullRequests = NonNullable<TaskQuery['task']>['pullRequests'];
type TaskRelationships = NonNullable<TaskQuery['task']>['relationships'];
type WorkspaceMembers = NonNullable<WorkspaceMembersQuery['workspace']>['members'];

const EMPTY_PULL_REQUESTS: TaskPullRequests = [];
const EMPTY_RELATIONSHIPS: TaskRelationships = [];
const EMPTY_MEMBERS: WorkspaceMembers = [];

interface TaskDetailProps {
  taskId: string;
  sessions: TerminalSessionInfo[];
  refreshSessions: () => void;
}

export function TaskDetail({ taskId, sessions, refreshSessions }: TaskDetailProps) {
  const [uploadFiles] = useState(createBatchUploader);
  const platform = usePlatform();
  const { data, fetching, error, refetch } = useTask(taskId);
  const { updateTask, attachTaskImages } = useUpdateTask();
  const { archiveTask } = useArchiveTask();
  const { current, navigate, goToParent } = useNavigation();
  const { currentWorkspace } = useWorkspace();
  // The tab is part of the page's address, so a link or a reload opens the same tab.
  const tab: TaskDetailTab = current.tab === 'graph' ? 'graph' : 'details';
  const selectTab = useCallback(
    (next: TaskDetailTab) => navigate({ ...current, tab: next }),
    [current, navigate],
  );
  const [agentError, setAgentError] = useState<{
    message: string;
    suggestion: string;
  } | null>(null);
  const {
    directory: projectDirectory,
    loading: dirLoading,
    updateDirectory,
  } = useProjectDirectory(data?.task?.projectId);

  const { projects: workspaceProjects } = useWorkspaceData();
  const { data: membersData } = useWorkspaceMembers(currentWorkspace?.slug ?? '');
  const rawMembers = membersData?.workspace?.members;
  const workspaceMembers = useMemo(() => rawMembers ?? EMPTY_MEMBERS, [rawMembers]);

  const task = data?.task;
  const activeSession = useMemo(
    () => sessions.find((s) => isActiveSessionStatus(s.status)),
    [sessions],
  );
  const errorSession = useMemo(
    () => sessions.find((s) => s.status === SessionStatus.Error),
    [sessions],
  );

  const buildMetadata = useCallback(
    () => ({
      displayId: task?.displayId ?? '',
      title: task?.title ?? '',
      description: task?.description ?? null,
      projectName: task?.project?.name ?? null,
      workspaceSlug: currentWorkspace?.slug ?? '',
      isExternal: task?.isExternal ?? false,
    }),
    [
      task?.displayId,
      task?.title,
      task?.description,
      task?.project?.name,
      task?.isExternal,
      currentWorkspace?.slug,
    ],
  );

  const setHeaderControls = useSetTaskHeaderControls();

  const refreshSessionsRef = useRef(refreshSessions);
  useEffect(() => {
    refreshSessionsRef.current = refreshSessions;
  }, [refreshSessions]);

  const handleStatusChange = useCallback(
    async (newStatus: TaskStatus) => {
      if (isTerminalStatus(newStatus) && activeSession && platform.kind === 'electron') {
        await platform.orca.agent.stop(activeSession.id);
        refreshSessionsRef.current();
      }
      await updateTask(taskId, { status: newStatus });
    },
    [platform, activeSession, updateTask, taskId],
  );

  const handleArchive = useCallback(async () => {
    await archiveTask(taskId);
    goToParent();
  }, [archiveTask, taskId, goToParent]);

  // Once the task loads, give the page its display ID address and the breadcrumbs their names.
  const pageNames = useMemo(
    () =>
      task && task.id === taskId
        ? {
            displayId: task.displayId,
            taskName: task.title,
            projectId: task.projectId ?? undefined,
            projectName: task.project?.name,
          }
        : null,
    [task, taskId],
  );
  useNameCurrentPage(pageNames);

  const handleMutate = useCallback(() => refetch({ requestPolicy: 'network-only' }), [refetch]);

  const pullRequests = task?.pullRequests ?? EMPTY_PULL_REQUESTS;
  const relationships = task?.relationships ?? EMPTY_RELATIONSHIPS;
  const currentWorkspaceId = currentWorkspace?.id ?? '';

  useEffect(() => {
    if (!task) {
      setHeaderControls(null);
      return;
    }
    const next = {
      displayId: task.displayId,
      taskId,
      activeSession,
      errorSession,
      projectDirectory: projectDirectory ?? null,
      refreshSessions,
      buildMetadata,
      onAgentError: setAgentError,
    };
    setHeaderControls((prev) => {
      if (
        prev &&
        prev.displayId === next.displayId &&
        prev.taskId === next.taskId &&
        prev.activeSession === next.activeSession &&
        prev.errorSession === next.errorSession &&
        prev.projectDirectory === next.projectDirectory
      ) {
        return prev;
      }
      return next;
    });
    return () => setHeaderControls(null);
  }, [
    task,
    taskId,
    activeSession,
    errorSession,
    projectDirectory,
    refreshSessions,
    buildMetadata,
    setHeaderControls,
  ]);

  if (fetching && !data) {
    return <TaskDetailSkeleton />;
  }

  if (error) {
    return (
      <div className="p-4 md:p-6 text-error">
        <p>Error loading task: {error.message}</p>
      </div>
    );
  }

  if (!task) {
    if (fetching) {
      return <TaskDetailSkeleton />;
    }
    return (
      <div className="p-4 md:p-6 text-fg-muted">
        <p>Task not found.</p>
      </div>
    );
  }

  return (
    <div className="max-w-[1100px] mx-auto px-4 md:px-6 pt-6 pb-10">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-10 items-start">
        <div className="min-w-0 animate-fade-in">
          <div className="mb-8" style={{ animationDelay: '0ms' }}>
            {task.parent && (
              <TaskParentLink parent={task.parent} taskId={taskId} onMutate={handleMutate} />
            )}
            <TaskDetailHeader
              displayId={task.displayId}
              title={task.title}
              isExternal={task.isExternal}
              taskId={taskId}
              updateTask={updateTask}
            />
            <div className="flex items-center gap-2 flex-wrap mt-4">
              <StatusChip
                status={task.status}
                onChange={handleStatusChange}
                variant="inline"
                testId="status-chip-hero"
              />
              {task.isBlocked && <BlockedTag className="text-label-sm" />}
              <PriorityChip
                priority={task.priority}
                onChange={(priority) => updateTask(task.id, { priority })}
                variant="inline"
                testId="priority-chip-hero"
              />
              <ProjectChip
                projectId={task.projectId}
                projects={workspaceProjects}
                onChange={(projectId) => updateTask(task.id, { projectId })}
                variant="inline"
                testId="project-chip-hero"
              />
              <AssigneeChip
                assignee={task.assignee ?? null}
                members={workspaceMembers}
                onChange={(assigneeId) => updateTask(task.id, { assigneeId })}
                variant="inline"
                testId="assignee-chip-hero"
              />
            </div>
          </div>

          {agentError && (
            <div
              className="mb-6 p-3 bg-error-muted border border-error-strong rounded-md"
              data-testid="agent-error"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-error text-body-sm">{agentError.message}</p>
                  <p className="text-error/70 text-label-sm mt-1">{agentError.suggestion}</p>
                </div>
                <button
                  onClick={() => setAgentError(null)}
                  className="text-error hover:text-error text-label-md ml-2"
                  data-testid="dismiss-error"
                >
                  <X className={iconSize.sm} />
                </button>
              </div>
            </div>
          )}

          <TaskDetailTabs selected={tab} onSelect={selectTab} />

          <div
            role="tabpanel"
            id={panelId(tab)}
            aria-labelledby={tabId(tab)}
            className={tab === 'details' ? 'pt-8' : 'pt-6 animate-fade-in'}
          >
            {tab === 'details' ? (
              <>
                <div
                  className="animate-fade-in"
                  style={{ animationDelay: '80ms', animationFillMode: 'backwards' }}
                >
                  <TaskDetailDescription
                    description={task.description ?? null}
                    isExternal={task.isExternal}
                    taskId={taskId}
                    updateTask={updateTask}
                  />
                </div>

                <div
                  className="mt-10 space-y-8 animate-fade-in"
                  style={{ animationDelay: '160ms', animationFillMode: 'backwards' }}
                >
                  <TaskDecisionList decisions={task.blockingDecisions} taskId={taskId} />
                  <TaskSubTaskList
                    subTasks={task.subTasks}
                    taskId={taskId}
                    workspaceId={currentWorkspaceId}
                    projectId={task.projectId ?? null}
                    onMutate={handleMutate}
                  />
                  <div>
                    <TaskAttachments attachments={task.attachments} />
                    <TaskFileUpload
                      key={task.id}
                      upload={async (files) => {
                        const result = await attachTaskImages({
                          taskId: task.id,
                          uploadIds: await uploadFiles('TASK', task.id, files),
                        });
                        if (result.error) return graphQLErrorMessage(result.error);
                        handleMutate();
                        return null;
                      }}
                    />
                  </div>
                  <PullRequestList
                    pullRequests={pullRequests}
                    taskId={taskId}
                    onMutate={handleMutate}
                  />
                  <TaskRelationshipList
                    relationships={relationships}
                    taskId={taskId}
                    workspaceId={currentWorkspaceId}
                    onMutate={handleMutate}
                  />
                  <CommentsSection subject={{ kind: 'task', id: taskId }} />
                </div>

                <div
                  className="mt-10 pt-8 border-t border-edge-subtle animate-fade-in"
                  style={{ animationDelay: '240ms', animationFillMode: 'backwards' }}
                >
                  <TaskActivityFeed taskId={taskId} />
                </div>
              </>
            ) : (
              <TaskGraphView taskId={taskId} />
            )}
          </div>
        </div>

        <aside
          className="mt-10 pt-8 border-t border-edge-subtle lg:mt-0 lg:pt-0 lg:border-t-0 lg:sticky lg:top-[calc(var(--page-header-height)+1.5rem)] lg:self-start lg:max-h-[calc(100dvh-var(--page-header-height)-var(--page-footer-height,0px)-3rem)] lg:overflow-y-auto lg:pl-8 lg:border-l lg:border-edge animate-fade-in"
          style={{ animationDelay: '120ms', animationFillMode: 'backwards' }}
        >
          <TaskDetailSidebar
            task={task}
            updateTask={updateTask}
            handleStatusChange={handleStatusChange}
            handleArchive={handleArchive}
            workspaceProjects={workspaceProjects}
            workspaceMembers={workspaceMembers}
            currentWorkspaceId={currentWorkspaceId}
            projectDirectory={projectDirectory ?? null}
            dirLoading={dirLoading}
            updateDirectory={updateDirectory}
          />
        </aside>
      </div>
    </div>
  );
}

function TaskFileUpload({
  upload,
}: {
  upload: (files: ReturnType<typeof useAttachmentPicker>['files']) => Promise<string | null>;
}) {
  const picker = useAttachmentPicker();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    const message = await upload(picker.files).catch(() => 'Upload failed. Try again.');
    setBusy(false);
    setError(message);
    if (!message) picker.clear();
  }
  return (
    <>
      <AttachmentPicker picker={picker} disabled={busy} />
      {picker.files.length > 0 && (
        <button
          type="button"
          className="rounded-md bg-accent text-on-accent text-label-md px-3 py-1.5"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? 'Uploading…' : 'Upload to task'}
        </button>
      )}
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
    </>
  );
}
