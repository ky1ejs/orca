import { useState } from 'react';
import { useNavigation } from '../../navigation/context.js';
import { markdownPreview } from '../../utils/markdownPreview.js';
import { splitDoneProjects } from '../../utils/done-projects.js';
import { formatRelativeDate } from '../../utils/formatRelativeDate.js';
import { DoneProjectsToggle } from './DoneProjectsToggle.js';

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
