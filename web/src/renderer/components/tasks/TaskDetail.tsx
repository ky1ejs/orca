import { createBatchUploader } from '../../graphql/uploads.js';
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useSyncExternalStore,
  useRef,
} from 'react';
import { X } from 'lucide-react';
import { SessionStatus, isActiveSessionStatus } from '../../../shared/session-status.js';
import { useSetTaskHeaderControls } from './TaskHeaderContext.js';
import {
  useTask,
  useUpdateTask,
  useArchiveTask,
  useWorkspaceMembers,
  useMe,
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
import { TaskDetailHeader } from './TaskDetailHeader.js';
import { TaskDetailDescription } from './TaskDetailDescription.js';
import { TaskDetailSidebar } from './TaskDetailSidebar.js';
import { useTaskDetailSection } from './useTaskDetailSection.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { TaskAttachments } from './TaskAttachments.js';
import { TaskDecisionList } from '../decisions/TaskDecisionList.js';
import { Button } from '../ui/Button.js';
import { IconButton } from '../ui/IconButton.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { TaskDetailTabs, panelId, tabId, type TaskDetailTab } from './TaskDetailTabs.js';
import { TaskGraphView } from './graph/TaskGraphView.js';
import { TaskStatusBand } from './TaskStatusBand.js';

type TaskPullRequests = NonNullable<TaskQuery['task']>['pullRequests'];
type TaskRelationships = NonNullable<TaskQuery['task']>['relationships'];
type WorkspaceMembers = NonNullable<WorkspaceMembersQuery['workspace']>['members'];

const EMPTY_PULL_REQUESTS: TaskPullRequests = [];
const EMPTY_RELATIONSHIPS: TaskRelationships = [];
const EMPTY_MEMBERS: WorkspaceMembers = [];

// Tailwind's lg breakpoint, where the properties rail sits beside the description.
const WIDE_TASK_LAYOUT = '(min-width: 64rem)';

function subscribeToLayout(onChange: () => void) {
  const query = window.matchMedia?.(WIDE_TASK_LAYOUT);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

function hasWideLayout() {
  return window.matchMedia?.(WIDE_TASK_LAYOUT).matches ?? false;
}

interface TaskDetailProps {
  taskId: string;
  sessions: TerminalSessionInfo[];
  refreshSessions: () => void;
}

export function TaskDetail({ taskId, sessions, refreshSessions }: TaskDetailProps) {
  const [uploadFiles] = useState(createBatchUploader);
  const railRef = useRef<HTMLDivElement>(null);
  const wide = useSyncExternalStore(subscribeToLayout, hasWideLayout, () => false);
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
  const { data: meData } = useMe();
  const rawMembers = membersData?.workspace?.members;
  const workspaceMembers = useMemo(() => rawMembers ?? EMPTY_MEMBERS, [rawMembers]);

  const task = data?.task;
  const detailsTaskId = tab === 'details' && !error ? (task?.id ?? null) : null;
  const descriptionSection = useTaskDetailSection(wide, detailsTaskId);
  const activitySection = useTaskDetailSection(wide, detailsTaskId);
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

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!wide || !rail || typeof ResizeObserver === 'undefined') return;

    // A short rail sticks below the header. A tall rail scrolls with the page
    // until its bottom clears the terminal, so every item can be reached.
    const measure = () => rail.style.setProperty('--task-rail-height', `${rail.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [task?.id, error, wide]);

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

  const description = (
    <section>
      <SectionHeading title="Description" />
      <TaskDetailDescription
        description={task.description ?? null}
        isExternal={task.isExternal}
        taskId={taskId}
        updateTask={updateTask}
      />
    </section>
  );
  const activity = (
    <section className="space-y-6" aria-labelledby="task-activity-heading">
      <SectionHeading id="task-activity-heading" title="Activity" />
      <TaskActivityFeed key={taskId} taskId={taskId} />
    </section>
  );
  const project = task.project;

  return (
    <div className="mx-auto max-w-[1160px] px-5 pt-6 pb-10 md:px-8 xl:pt-9">
      <div className="mb-4">
        {task.parent && (
          <TaskParentLink parent={task.parent} taskId={taskId} onMutate={handleMutate} />
        )}
        <TaskDetailHeader
          key={task.id}
          workspaceName={currentWorkspace?.name ?? currentWorkspace?.slug}
          project={
            project
              ? {
                  name: project.name,
                  open: () =>
                    navigate({ view: 'project', id: project.id, projectName: project.name }),
                }
              : undefined
          }
          displayId={task.displayId}
          title={task.title}
          isExternal={task.isExternal}
          taskId={taskId}
          updateTask={updateTask}
        />
        <TaskStatusBand
          task={task}
          meId={meData?.me?.id}
          projectDirectory={projectDirectory ?? null}
          directoryLoading={dirLoading}
          onMutate={handleMutate}
        />
      </div>

      {agentError && (
        <div
          className="mb-6 rounded-md border border-error-strong bg-error-muted p-3"
          data-testid="agent-error"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-body-sm text-error">{agentError.message}</p>
              <p className="mt-1 text-label-sm text-error/70">{agentError.suggestion}</p>
            </div>
            <IconButton
              label="Dismiss agent error"
              icon={<X />}
              onClick={() => setAgentError(null)}
              data-testid="dismiss-error"
            />
          </div>
        </div>
      )}

      <TaskDetailTabs selected={tab} onSelect={selectTab} />

      <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className="pt-5">
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] lg:items-start lg:gap-x-8 xl:gap-x-12">
          {tab === 'graph' ? (
            <div className="min-w-0 lg:col-start-1 lg:row-start-1">
              <TaskGraphView taskId={taskId} />
            </div>
          ) : (
            <div className="contents lg:col-start-1 lg:row-start-1 lg:block lg:min-w-0 lg:space-y-8">
              <div ref={descriptionSection.desktopSlot} className="empty:hidden" />
              <div ref={activitySection.desktopSlot} className="empty:hidden" />
            </div>
          )}
          <div
            ref={railRef}
            data-testid="task-detail-rail"
            className="min-w-0 space-y-6 lg:sticky lg:col-start-2 lg:row-start-1 lg:space-y-5 lg:top-[min(calc(var(--page-header-height)+1rem),calc(100dvh-var(--page-footer-height,0px)-var(--task-rail-height,0px)-1rem))]"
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
            >
              {tab === 'details' && (
                <>
                  <PullRequestList
                    pullRequests={pullRequests}
                    taskId={taskId}
                    onMutate={handleMutate}
                  />
                  <div ref={descriptionSection.phoneSlot} className="empty:hidden" />
                  <TaskRelationshipList
                    relationships={relationships}
                    taskId={taskId}
                    workspaceId={currentWorkspaceId}
                    onMutate={handleMutate}
                  />
                  <div className="min-w-0">
                    <TaskDecisionList decisions={task.blockingDecisions} taskId={taskId} />
                  </div>
                  <div className="min-w-0">
                    <TaskSubTaskList
                      subTasks={task.subTasks}
                      taskId={taskId}
                      workspaceId={currentWorkspaceId}
                      projectId={task.projectId ?? null}
                      onMutate={handleMutate}
                    />
                  </div>
                  <div className="min-w-0">
                    <TaskAttachments attachments={task.attachments} showWhenEmpty />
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
                </>
              )}
            </TaskDetailSidebar>
          </div>
          {tab === 'details' && <div ref={activitySection.phoneSlot} className="empty:hidden" />}
        </div>
        {tab === 'details' && (
          <>
            {descriptionSection.render(description)}
            {activitySection.render(activity)}
          </>
        )}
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
        <Button size="sm" busy={busy} busyLabel="Uploading…" onClick={() => void submit()}>
          Upload to task
        </Button>
      )}
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
    </>
  );
}
