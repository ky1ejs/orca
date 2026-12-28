import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { useCreateInitiative } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { ProjectListSkeleton } from '../layout/Skeleton.js';
import { ProjectCards } from '../projects/ProjectCards.js';
import { splitDoneProjects } from '../../utils/done-projects.js';
import { Field } from '../ui/Field.js';
import { markdownPreview } from '../../utils/markdownPreview.js';

export function InitiativeList() {
  const { currentWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const { initiatives, projects: allProjects, fetching, error } = useWorkspaceData();
  const { createInitiative } = useCreateInitiative();
  const { navigate } = useNavigation();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [createWorkspaceId, setCreateWorkspaceId] = useState('');
  const destination = workspaces.find(({ id }) => id === createWorkspaceId);
  const [createError, setCreateError] = useState<string>();
  const [creating, setCreating] = useState(false);

  const handleCreate = async () => {
    if (!name.trim() || !destination || creating) return;
    setCreateError(undefined);
    setCreating(true);
    try {
      const result = await createInitiative({
        name: name.trim(),
        description: description.trim() || undefined,
        workspaceId: destination.id,
      });
      if (result.error || !result.data?.createInitiative) {
        setCreateError(result.error?.message ?? 'Could not create the initiative.');
        return;
      }
      switchWorkspace(destination.slug);
      setName('');
      setDescription('');
      setShowCreate(false);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not create the initiative.');
    } finally {
      setCreating(false);
    }
  };

  if (fetching && initiatives.length === 0 && allProjects.length === 0) {
    return <ProjectListSkeleton />;
  }

  if (error) {
    return (
      <div className="p-4 md:p-6 text-error">
        <p>Error loading workspace: {error.message}</p>
      </div>
    );
  }

  const standaloneProjects = allProjects.filter((p) => !p.initiativeId);

  return (
    <div className="p-4 md:p-6">
      <div className="flex items-center justify-between gap-3 mb-6">
        <h1 className="min-w-0 text-heading-lg font-bold text-fg">Initiatives & Projects</h1>
        <button
          onClick={() => {
            setCreateWorkspaceId(currentWorkspace?.id ?? '');
            setCreateError(undefined);
            setShowCreate(!showCreate);
          }}
          disabled={creating}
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
              New Initiative
            </>
          )}
        </button>
      </div>

      {showCreate && (
        <div className="mb-6 p-4 bg-surface-raised rounded-lg border border-edge">
          <div className="space-y-3">
            <input
              type="text"
              placeholder="Initiative name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge rounded-md text-fg placeholder-fg-faint text-body-sm focus-ring"
              autoFocus
            />
            <textarea
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge rounded-md text-fg placeholder-fg-faint text-body-sm focus-ring resize-none"
              rows={3}
            />
            <Field
              type="select"
              label="Workspace"
              value={destination?.id ?? ''}
              onChange={setCreateWorkspaceId}
              options={workspaces.map(({ id, name }) => ({ value: id, label: name }))}
              disabled={creating}
            />
            {createError && (
              <p role="alert" className="text-error">
                {createError}
              </p>
            )}
            <button
              onClick={handleCreate}
              disabled={!name.trim() || !destination || creating}
              className="px-3 py-1.5 bg-accent hover:bg-accent-hover disabled:bg-surface-inset disabled:text-fg-faint text-on-accent text-label-md rounded-md transition-colors"
            >
              Create Initiative
            </button>
          </div>
        </div>
      )}

      {/* Initiatives */}
      {initiatives.length > 0 && (
        <div className="mb-8">
          <h2 className="text-heading-sm font-semibold text-fg-muted mb-3">Initiatives</h2>
          <div className="space-y-2">
            {initiatives.map((initiative) => {
              const doneCount = splitDoneProjects(initiative.projects).done.length;
              return (
                <button
                  key={initiative.id}
                  onClick={() =>
                    navigate({
                      view: 'initiative',
                      id: initiative.id,
                      initiativeName: initiative.name,
                    })
                  }
                  className="w-full text-left p-4 bg-surface-raised hover:bg-surface-hover rounded-lg border border-edge transition-colors"
                >
                  <h3 className="text-fg font-medium">{initiative.name}</h3>
                  {initiative.description && (
                    <p className="text-fg-muted text-body-sm mt-1 line-clamp-2">
                      {markdownPreview(initiative.description)}
                    </p>
                  )}
                  <p className="text-fg-faint text-label-sm mt-2">
                    {initiative.projects.length}{' '}
                    {initiative.projects.length === 1 ? 'project' : 'projects'}
                    {doneCount > 0 && `, ${doneCount} done`}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Standalone Projects */}
      {standaloneProjects.length > 0 && (
        <div>
          <h2 className="text-heading-sm font-semibold text-fg-muted mb-3">Projects</h2>
          <ProjectCards projects={standaloneProjects} />
        </div>
      )}

      {initiatives.length === 0 && standaloneProjects.length === 0 && !showCreate && (
        <div className="text-center py-12">
          <p className="text-fg-muted text-body-md">No initiatives or projects yet.</p>
          <p className="text-fg-faint text-body-sm mt-1">
            Create an initiative to group related projects together.
          </p>
        </div>
      )}
    </div>
  );
}
