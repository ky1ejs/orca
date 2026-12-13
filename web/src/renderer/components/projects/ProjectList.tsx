import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { useCreateProject } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { ProjectListSkeleton } from '../layout/Skeleton.js';
import { EmptyProjectList } from '../layout/EmptyState.js';
import { markdownPreview } from '../../utils/markdownPreview.js';

export function ProjectList() {
  const { currentWorkspace } = useWorkspace();
  const { projects, fetching, error } = useWorkspaceData();
  const { createProject } = useCreateProject();
  const { navigate } = useNavigation();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const handleCreate = async () => {
    if (!name.trim() || !currentWorkspace) return;
    await createProject({
      name: name.trim(),
      description: description.trim() || undefined,
      workspaceId: currentWorkspace.id,
    });
    setName('');
    setDescription('');
    setShowCreate(false);
  };

  if (fetching && projects.length === 0) {
    return <ProjectListSkeleton />;
  }

  if (error) {
    return (
      <div className="p-4 md:p-6 text-error">
        <p>Error loading projects: {error.message}</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6">
      <div className="flex items-center justify-between gap-3 mb-6">
        <h1 className="min-w-0 text-heading-lg font-bold text-fg">Projects</h1>
        <button
          onClick={() => setShowCreate(!showCreate)}
          className="flex-shrink-0 whitespace-nowrap px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors inline-flex items-center"
        >
          {showCreate ? (
            <>
              <X className={`${iconSize.sm} mr-1`} />
              Cancel
            </>
          ) : (
            <>
              <Plus className={`${iconSize.sm} mr-1`} />
              New Project
            </>
          )}
        </button>
      </div>

      {showCreate && (
        <div className="mb-6 p-4 bg-surface-raised rounded-lg border border-edge">
          <div className="space-y-3">
            <input
              type="text"
              placeholder="Project name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-subtle"
              autoFocus
            />
            <textarea
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-subtle resize-none"
              rows={3}
            />
            <button
              onClick={handleCreate}
              disabled={!name.trim()}
              className="px-3 py-1.5 bg-accent hover:bg-accent-hover disabled:bg-surface-hover disabled:text-fg-faint text-on-accent text-label-md rounded-md transition-colors"
            >
              Create Project
            </button>
          </div>
        </div>
      )}

      {projects.length === 0 && !showCreate ? (
        <EmptyProjectList onCreateProject={() => setShowCreate(true)} />
      ) : projects.length === 0 ? null : (
        <div className="space-y-2">
          {projects.map((project) => (
            <button
              key={project.id}
              onClick={() =>
                navigate({ view: 'project', id: project.id, projectName: project.name })
              }
              className="w-full text-left p-4 bg-surface-raised hover:bg-surface-hover rounded-lg border border-edge transition-colors"
            >
              <h3 className="text-fg font-medium">{project.name}</h3>
              {project.description && (
                <p className="text-fg-muted text-body-sm mt-1 line-clamp-2">
                  {markdownPreview(project.description)}
                </p>
              )}
              <p className="text-fg-faint text-label-sm mt-2">
                {project.tasks.length} {project.tasks.length === 1 ? 'task' : 'tasks'}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
