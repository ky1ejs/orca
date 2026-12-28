import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from 'urql';
import { useCreateProject } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { ProjectsOverviewDocument } from '../../graphql/__generated__/generated.js';
import { ProjectListSkeleton } from '../layout/Skeleton.js';
import { Button } from '../ui/Button.js';
import { Dialog } from '../ui/Dialog.js';
import { Field } from '../ui/Field.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { ProjectOverviewRow } from './ProjectCards.js';
import { DoneProjectsToggle } from './DoneProjectsToggle.js';
import { groupProjects } from './project-overview.js';

export function ProjectList() {
  const { currentWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const { navigate } = useNavigation();
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: ProjectsOverviewDocument,
    requestPolicy: 'cache-and-network',
  });
  const [workspaceId, setWorkspaceId] = useState('');
  const [createWorkspaceId, setCreateWorkspaceId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [showLists, setShowLists] = useState(false);
  const [now, setNow] = useState(Date.now);
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === workspaceId);
  const workspaceOptions = workspaces.map(({ id, name }) => ({ value: id, label: name }));

  function refresh() {
    reexecute({ requestPolicy: 'network-only' });
  }

  useEffect(() => {
    const update = () => {
      setNow(Date.now());
      reexecute({ requestPolicy: 'network-only' });
    };
    // The global workspace provider subscribes only to the active workspace.
    // Poll while visible so projects in other workspaces stay current too.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') update();
    }, 30_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [reexecute]);

  if (!data && fetching && !error) return <ProjectListSkeleton />;

  // Intersect with current membership so cached rows cannot survive a revoked workspace.
  const visibleWorkspaces = (data?.workspaces ?? []).filter(
    (workspace) =>
      workspaces.some(({ id }) => id === workspace.id) &&
      (!selectedWorkspace || workspace.id === selectedWorkspace.id),
  );
  const { working, notStarted, lists, done } = groupProjects(
    visibleWorkspaces,
    data?.me.id ?? '',
    now,
  );
  const initiatives = visibleWorkspaces.flatMap((workspace) =>
    workspace.initiatives.map((initiative) => ({ initiative, workspace })),
  );
  const newProjectWorkspace = selectedWorkspace ?? currentWorkspace;
  const hasProjects = working.length + notStarted.length + lists.length + done.length > 0;

  return (
    <div className="mx-auto max-w-[1160px] px-5 py-6 md:px-10 md:py-9">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-3">
        <h1 className="min-w-0 text-heading-xl font-bold text-fg">Projects</h1>
        <div className="flex flex-wrap items-end gap-3">
          {workspaces.length > 1 && (
            <Field
              type="select"
              label="Workspace filter"
              value={selectedWorkspace?.id ?? ''}
              onChange={(id) => {
                setWorkspaceId(id);
                setShowDone(false);
                setShowLists(false);
                refresh();
              }}
              options={[{ value: '', label: 'All workspaces' }, ...workspaceOptions]}
            />
          )}
          <Button
            variant="secondary"
            size="lg"
            disabled={!newProjectWorkspace}
            onClick={() => setCreateWorkspaceId(newProjectWorkspace?.id ?? null)}
          >
            New project
          </Button>
        </div>
      </div>

      {createWorkspaceId && (
        <CreateProject
          initialWorkspaceId={createWorkspaceId}
          workspaceOptions={workspaceOptions}
          onDismiss={() => setCreateWorkspaceId(null)}
          onCreated={(destination) => {
            if (selectedWorkspace && selectedWorkspace.id !== destination) {
              setWorkspaceId(destination);
              setShowDone(false);
            }
            // A new project starts in Lists. Reveal it even when the compact list is full.
            setShowLists(true);
            setCreateWorkspaceId(null);
            refresh();
          }}
        />
      )}

      {error && (
        <div className="mb-6 flex items-center gap-3">
          <p className="text-body-sm text-error" role="alert">
            Could not load projects.
          </p>
          <Button variant="secondary" onClick={refresh}>
            Retry
          </Button>
        </div>
      )}

      {!error && data && !hasProjects && <p className="text-body text-fg-muted">No projects yet</p>}

      {working.length > 0 && (
        <section aria-label="Working towards an outcome">
          <SectionHeading title="Working towards an outcome" count={working.length} />
          {working.map((project) => (
            <ProjectOverviewRow key={project.id} project={project} kind="working" />
          ))}
        </section>
      )}

      {(notStarted.length > 0 || lists.length > 0) && (
        <div
          className={`grid min-w-0 gap-8 lg:grid-cols-2 lg:gap-12 ${working.length ? 'mt-10' : ''}`}
        >
          {notStarted.length > 0 && (
            <section className="min-w-0" aria-label="Not started">
              <SectionHeading title="Not started" count={notStarted.length} />
              {notStarted.map((project) => (
                <ProjectOverviewRow key={project.id} project={project} kind="notStarted" />
              ))}
            </section>
          )}
          {lists.length > 0 && (
            <section className="min-w-0" aria-label="Lists">
              <SectionHeading title="Lists, with no end date" count={lists.length} />
              {(showLists ? lists : lists.slice(0, 6)).map((project) => (
                <ProjectOverviewRow key={project.id} project={project} kind="list" />
              ))}
              {!showLists && lists.length > 6 && (
                <Button variant="quiet" onClick={() => setShowLists(true)}>
                  Show {lists.length - 6} more
                </Button>
              )}
            </section>
          )}
        </div>
      )}

      {done.length > 0 && (
        <section className="mt-6" aria-label="Done projects">
          <DoneProjectsToggle
            count={done.length}
            isOpen={showDone}
            className="focus-ring min-h-8 touch:min-h-12"
            onToggle={() => setShowDone(!showDone)}
          />
          {showDone &&
            done.map((project) => (
              <ProjectOverviewRow key={project.id} project={project} kind="done" />
            ))}
        </section>
      )}

      {initiatives.length > 0 && (
        <section className="mt-10" aria-label="Initiatives">
          <SectionHeading title="Initiatives" count={initiatives.length} />
          {initiatives.map(({ initiative, workspace }) => (
            <button
              key={initiative.id}
              type="button"
              className="focus-ring flex w-full flex-wrap items-baseline gap-x-2 border-b border-edge-subtle py-3 text-left text-body text-fg hover:bg-surface-hover touch:min-h-12"
              onClick={() => {
                switchWorkspace(workspace.slug);
                navigate({
                  view: 'initiative',
                  id: initiative.id,
                  initiativeName: initiative.name,
                });
              }}
            >
              <span className="min-w-0 break-words">{initiative.name}</span>
              <span className="text-label-sm text-fg-muted">{workspace.name}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

function CreateProject({
  initialWorkspaceId,
  workspaceOptions,
  onDismiss,
  onCreated,
}: {
  initialWorkspaceId: string;
  workspaceOptions: { value: string; label: string }[];
  onDismiss: () => void;
  onCreated: (workspaceId: string) => void;
}) {
  const { createProject, fetching } = useCreateProject();
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string>();
  const canCreate =
    !!name.trim() && workspaceOptions.some((option) => option.value === workspaceId);

  function dismiss() {
    if (!fetching) onDismiss();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || fetching) return;
    setError(undefined);
    const result = await createProject({
      name: name.trim(),
      description: description.trim() || undefined,
      workspaceId,
    });
    if (result.error || !result.data?.createProject) {
      setError(result.error?.message ?? 'Could not create project.');
      return;
    }
    onCreated(workspaceId);
  }

  return (
    <Dialog open title="New project" onDismiss={dismiss}>
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label="Project name"
          value={name}
          onChange={setName}
          disabled={fetching}
          inputProps={{ required: true }}
        />
        <Field
          type="select"
          label="Workspace"
          value={workspaceId}
          onChange={setWorkspaceId}
          disabled={fetching}
          options={workspaceOptions}
        />
        <label className="block text-label-md text-fg-secondary">
          Description (optional)
          <textarea
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            disabled={fetching}
            rows={3}
            className="focus-ring mt-1 block w-full rounded-md border border-edge-control bg-surface-raised p-3 text-body text-fg disabled:opacity-50"
          />
        </label>
        {error && (
          <p role="alert" className="text-body-sm text-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={dismiss} disabled={fetching}>
            Cancel
          </Button>
          <Button type="submit" busy={fetching} disabled={!canCreate}>
            Create project
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
