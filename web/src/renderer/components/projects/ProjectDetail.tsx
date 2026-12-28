import { useQuery } from 'urql';
import {
  ProjectDecisionLinksDocument,
  ProjectGoalDocument,
  type ProjectQuery,
} from '../../graphql/__generated__/generated.js';
import { BlockingDecisionList } from '../decisions/TaskDecisionList.js';
import { AttachmentSection } from '../attachments/AttachmentSection.js';
import { ProjectChecks } from './ProjectChecks.js';
import { ProjectGoal } from './ProjectGoal.js';
import { Button } from '../ui/Button.js';
import { ProjectDescription } from './ProjectDescription.js';
import { useMemo, useState } from 'react';
import { CircleCheck, RotateCcw } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { formatRelativeDate } from '../../utils/formatRelativeDate.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { isTerminalStatus } from '../../utils/task-status.js';
import { useProject, useUpdateProject, useArchiveProject, useMe } from '../../hooks/useGraphQL.js';
import { useNavigation, useNameCurrentPage } from '../../navigation/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { TaskTable } from '../tasks/TaskTable.js';
import { ProjectDetailSkeleton } from '../layout/Skeleton.js';
import { ProjectActivityFeed } from '../activity/ProjectActivityFeed.js';
import { CommentsSection } from '../comments/CommentsSection.js';
import { DetailHeader } from '../layout/DetailHeader.js';

interface ProjectDetailProps {
  projectId: string;
}

export function ProjectDetail({ projectId }: ProjectDetailProps) {
  const { data, fetching, error, refetch } = useProject(projectId);
  const project = data?.project;
  const doneWhen = project?.doneWhen ?? [];
  const isGoal = doneWhen.length > 0;
  const [{ data: goal, error: goalError }, refetchGoal] = useQuery({
    query: ProjectGoalDocument,
    variables: { id: projectId },
    pause: !isGoal,
  });
  const { data: viewer } = useMe();
  const [{ data: links }] = useQuery({
    query: ProjectDecisionLinksDocument,
    variables: { id: projectId },
    pause: !project || isGoal,
  });
  const { updateProject } = useUpdateProject();
  const { archiveProject } = useArchiveProject();
  const { navigate, goToParent } = useNavigation();
  const { workspace: workspaceData } = useWorkspaceData();
  const [editing, setEditing] = useState(false);
  const [doneError, setDoneError] = useState<{ projectId: string; message: string } | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [defaultDirectory, setDefaultDirectory] = useState('');
  const [initiativeId, setInitiativeId] = useState('');

  // A project opened from its address has no name for the breadcrumbs until it loads.
  const loadedName = data?.project?.name;
  useNameCurrentPage(
    useMemo(() => (loadedName ? { projectName: loadedName } : null), [loadedName]),
  );

  if (fetching && !data) {
    return <ProjectDetailSkeleton />;
  }

  if (error) {
    return (
      <div className="p-4 md:p-6 text-error">
        <p>Error loading project: {error.message}</p>
      </div>
    );
  }

  if (!project) {
    if (fetching) {
      return <ProjectDetailSkeleton />;
    }
    return (
      <div className="p-4 md:p-6 text-fg-muted">
        <p>Project not found.</p>
      </div>
    );
  }

  const initiatives = workspaceData?.initiatives ?? [];

  const startEditing = () => {
    setName(project.name);
    setDescription(project.description ?? '');
    setDefaultDirectory(project.defaultDirectory ?? '');
    setInitiativeId(project.initiativeId ?? '');
    setEditing(true);
  };

  const handleSave = async () => {
    await updateProject(projectId, {
      name: name.trim() || undefined,
      description: description.trim() || undefined,
      defaultDirectory: defaultDirectory.trim() || null,
      initiativeId: initiativeId || null,
    });
    setEditing(false);
  };

  const isDone = project.completedAt != null;
  const openTaskCount = project.tasks.filter((task) => !isTerminalStatus(task.status)).length;

  const handleToggleDone = async () => {
    const { error: failure } = await updateProject(projectId, { done: !isDone });
    setDoneError(failure ? { projectId, message: graphQLErrorMessage(failure) } : null);
  };

  const handleArchive = async () => {
    await archiveProject(projectId);
    goToParent();
  };

  const openTask = (
    task: Pick<NonNullable<ProjectQuery['project']>['tasks'][number], 'id' | 'title'>,
  ) =>
    navigate({
      view: 'task',
      id: task.id,
      projectId,
      projectName: project.name,
      taskName: task.title,
    });
  const checks = (
    <ProjectChecks
      key={projectId}
      projectId={projectId}
      checks={doneWhen}
      updatedAt={project.updatedAt}
      refresh={() => refetch({ requestPolicy: 'network-only' })}
    />
  );

  return (
    <div className={isGoal ? 'mx-auto max-w-[1120px] px-5 py-6 md:px-10 md:py-9' : 'p-4 md:p-6'}>
      {editing ? (
        <div className="mb-6 p-4 bg-surface-raised rounded-lg border border-edge">
          <div className="space-y-3">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm focus:outline-none focus:border-edge-control"
              autoFocus
            />
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description (Markdown supported)"
              className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-control resize-y field-sizing-content min-h-24 max-h-[60vh]"
              rows={3}
            />
            <input
              type="text"
              value={defaultDirectory}
              onChange={(e) => setDefaultDirectory(e.target.value)}
              placeholder="Default directory (e.g., /Users/you/projects/my-app)"
              className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-control font-mono"
            />
            <select
              value={initiativeId}
              onChange={(e) => setInitiativeId(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm focus:outline-none focus:border-edge-control"
            >
              <option value="">No initiative</option>
              {initiatives.map((initiative) => (
                <option key={initiative.id} value={initiative.id}>
                  {initiative.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <button
                onClick={handleSave}
                className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors"
              >
                Save
              </button>
              <button
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 bg-surface-hover hover:bg-surface-hover text-fg text-label-md rounded-md transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : (
        <DetailHeader
          title={project.name}
          largeTitle={isGoal}
          onEdit={startEditing}
          deleteQuestion="Delete this project?"
          onDelete={handleArchive}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={handleToggleDone}
              icon={isDone ? <RotateCcw /> : <CircleCheck />}
            >
              {isDone ? 'Reopen' : 'Mark done'}
            </Button>
          }
        >
          {doneError?.projectId === projectId && (
            <p className="text-error text-body-sm mt-2">{doneError.message}</p>
          )}
          {project.completedAt && (
            <p className="text-fg-muted text-body-sm mt-2 flex items-center gap-1.5">
              <CircleCheck className={`${iconSize.sm} text-success`} />
              Done {formatRelativeDate(project.completedAt)}
              {openTaskCount > 0 &&
                ` · ${openTaskCount} ${openTaskCount === 1 ? 'task' : 'tasks'} still open`}
            </p>
          )}
          {project.description && (
            <ProjectDescription
              key={projectId}
              description={project.description}
              attachments={project.attachments}
            />
          )}
          {project.defaultDirectory && (
            <p className="text-fg-faint text-body-sm font-mono mt-2 break-all">
              {project.defaultDirectory}
            </p>
          )}
          {project.initiative && (
            <p className="text-fg-faint text-body-sm mt-2">Initiative: {project.initiative.name}</p>
          )}
        </DetailHeader>
      )}

      {isGoal &&
        (goal?.project?.id === projectId ? (
          <ProjectGoal
            key={projectId}
            project={project}
            details={goal.project}
            meId={viewer?.me?.id}
            checks={checks}
            onTaskClick={openTask}
          />
        ) : (
          <>
            {goalError ? (
              <div role="alert" className="mb-4 text-body text-error">
                Couldn’t load project progress.{' '}
                <Button
                  variant="quiet"
                  onClick={() => refetchGoal({ requestPolicy: 'network-only' })}
                >
                  Retry
                </Button>
              </div>
            ) : (
              <p role="status" className="mb-4 text-body text-fg-muted">
                Loading project progress…
              </p>
            )}
            {checks}
            {goalError && (
              <TaskTable projectId={projectId} tasks={project.tasks} onTaskClick={openTask} />
            )}
          </>
        ))}

      <div className={isGoal ? 'mt-8 mb-4' : 'my-4'}>
        <AttachmentSection
          key={projectId}
          target="PROJECT"
          id={projectId}
          name={project.name}
          attachments={project.attachments}
          refresh={() => refetch({ requestPolicy: 'network-only' })}
        />
      </div>
      {!isGoal && (
        <>
          <BlockingDecisionList
            decisions={(links?.project?.blockingDecisions ?? [])
              .filter(({ blockedProjects }) => blockedProjects.some(({ id }) => id === projectId))
              .sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN'))}
            target="project"
          />
          <div className="mb-4">{checks}</div>
          <TaskTable projectId={projectId} tasks={project.tasks} onTaskClick={openTask} />
        </>
      )}

      <div className="mt-8">
        <CommentsSection subject={{ kind: 'project', id: projectId }} />
      </div>

      <div className="mt-6">
        <ProjectActivityFeed projectId={projectId} />
      </div>
    </div>
  );
}
