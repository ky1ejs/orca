import { useState } from 'react';
import { useNavigation } from '../../navigation/context.js';
import { markdownPreview } from '../../utils/markdownPreview.js';
import { splitDoneProjects } from '../../utils/done-projects.js';
import { formatRelativeDate } from '../../utils/formatRelativeDate.js';
import { DoneProjectsToggle } from './DoneProjectsToggle.js';
import { useWorkspace } from '../../workspace/context.js';
import { ProgressBar } from '../ui/ProgressBar.js';
import type { OverviewProject } from './project-overview.js';

interface ProjectSummary {
  id: string;
  name: string;
  description?: string | null;
  completedAt?: string | null;
  tasks: unknown[];
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const { navigate } = useNavigation();
  return (
    <button
      onClick={() => navigate({ view: 'project', id: project.id, projectName: project.name })}
      className="w-full text-left p-4 bg-surface-raised hover:bg-surface-hover rounded-lg border border-edge transition-colors"
    >
      <h3 className={`font-medium ${project.completedAt ? 'text-fg-muted' : 'text-fg'}`}>
        {project.name}
      </h3>
      {project.description && (
        <p className="text-fg-muted text-body-sm mt-1 line-clamp-2">
          {markdownPreview(project.description)}
        </p>
      )}
      <p className="text-fg-faint text-label-sm mt-2">
        {project.tasks.length} {project.tasks.length === 1 ? 'task' : 'tasks'}
        {project.completedAt && ` · Done ${formatRelativeDate(project.completedAt)}`}
      </p>
    </button>
  );
}

/** Project cards that open their project, with the done ones folded under the rest. */
export function ProjectCards({ projects }: { projects: ProjectSummary[] }) {
  const [showDone, setShowDone] = useState(false);
  const { active, done } = splitDoneProjects(projects);

  return (
    <div className="space-y-2">
      {active.map((project) => (
        <ProjectCard key={project.id} project={project} />
      ))}
      {done.length > 0 && (
        <DoneProjectsToggle
          count={done.length}
          isOpen={showDone}
          onToggle={() => setShowDone((shown) => !shown)}
          className="py-1.5 touch:py-3.5"
        />
      )}
      {showDone && done.map((project) => <ProjectCard key={project.id} project={project} />)}
    </div>
  );
}

export function ProjectOverviewRow({
  project,
  kind,
}: {
  project: OverviewProject;
  kind: 'working' | 'notStarted' | 'list' | 'done';
}) {
  const { navigate } = useNavigation();
  const { switchWorkspace } = useWorkspace();
  const working = kind === 'working';
  const quiet = project.quietDays >= 2;

  return (
    <button
      type="button"
      onClick={() => {
        switchWorkspace(project.workspace.slug);
        navigate({ view: 'project', id: project.id, projectName: project.name });
      }}
      className={`focus-ring grid w-full min-w-0 items-center gap-x-4 gap-y-2 border-b border-edge-subtle text-left hover:bg-surface-hover touch:min-h-12 ${
        working
          ? 'grid-cols-[minmax(0,1fr)_auto] py-4 lg:min-h-[75px] lg:grid-cols-[minmax(0,4fr)_minmax(0,3fr)_minmax(0,2.4fr)]'
          : 'grid-cols-[minmax(0,1fr)_auto] py-3'
      }`}
    >
      <span
        className={`min-w-0 break-words text-body ${working ? 'font-semibold text-fg' : 'text-fg'}`}
      >
        {project.name}
        <span className={`text-label-sm font-normal text-fg-muted ${working ? 'block' : 'ml-1'}`}>
          {project.workspace.name}
        </span>
      </span>
      {working ? (
        <>
          <span className="col-span-2 row-start-2 grid gap-1.5 text-label-sm text-fg-muted lg:col-span-1 lg:row-auto">
            <span>
              {project.doneCount} of {project.taskCount} done
            </span>
            <ProgressBar
              value={project.doneCount}
              max={project.taskCount}
              label={`Progress for ${project.name}`}
            />
          </span>
          <span
            className={`text-right text-label-sm ${
              project.needsYou ? 'text-permission' : quiet ? 'text-warning' : 'text-info'
            }`}
          >
            {project.needsYou > 0
              ? project.needsYou === 1
                ? '1 thing needs you'
                : `${project.needsYou} things need you`
              : quiet
                ? `No change for ${project.quietDays} days`
                : 'Moving'}
          </span>
        </>
      ) : (
        <span className="text-right text-label-sm text-fg-muted">
          {kind === 'list' && `${project.openCount} open`}
          {kind === 'notStarted' &&
            (project.taskCount === 0
              ? 'Not planned yet'
              : `${project.taskCount} ${project.taskCount === 1 ? 'task' : 'tasks'}`)}
          {kind === 'done' &&
            project.completedAt &&
            `Done ${formatRelativeDate(project.completedAt)}`}
        </span>
      )}
    </button>
  );
}
