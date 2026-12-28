import { useState, type FormEvent } from 'react';
import { useQuery } from 'urql';
import { useCreateTask } from '../../hooks/useGraphQL.js';
import { QuickCreateProjectsDocument } from '../../graphql/__generated__/generated.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { useNavigation } from '../../navigation/context.js';
import { Button } from '../ui/Button.js';
import { Dialog } from '../ui/Dialog.js';
import { Field } from '../ui/Field.js';

interface QuickCreateTaskProps {
  initialWorkspaceId?: string;
  onClose: () => void;
}

export function QuickCreateTask({ initialWorkspaceId, onClose }: QuickCreateTaskProps) {
  const { createTask } = useCreateTask();
  const { currentWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const { workspace } = useWorkspaceData();
  const { current, navigate } = useNavigation();
  const [title, setTitle] = useState('');
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId ?? currentWorkspace?.id ?? '');
  const [projectId, setProjectId] = useState(() => {
    if (!currentWorkspace || (initialWorkspaceId && initialWorkspaceId !== currentWorkspace.id))
      return '';
    if (current.view === 'project') return current.id ?? '';
    if (current.view !== 'task') return '';
    return (
      current.projectId ??
      workspace?.projects.find((project) => project.tasks.some((task) => task.id === current.id))
        ?.id ??
      ''
    );
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const destination = workspaces.find((item) => item.id === workspaceId);
  const scope = workspace?.id === destination?.id ? workspace : undefined;
  const [projectResult, refetchProjects] = useQuery({
    query: QuickCreateProjectsDocument,
    variables: { slug: destination?.slug ?? '' },
    pause: !destination || !!scope,
    requestPolicy: 'cache-and-network',
  });
  const projects =
    scope?.projects ??
    (projectResult.data?.workspace?.id === destination?.id
      ? projectResult.data?.workspace?.projects
      : undefined);
  const projectIsValid = !projectId || !!projects?.some((project) => project.id === projectId);
  const canSubmit = !!destination && !!title.trim() && projectIsValid && !submitting;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || !destination) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await createTask({
        title: title.trim(),
        workspaceId: destination.id,
        projectId: projectId || null,
      });
      const taskId = result.data?.createTask?.id;
      if (result.error || !taskId) {
        setError(result.error?.message ?? 'Could not create the task.');
        return;
      }
      switchWorkspace(destination.slug);
      navigate({ view: 'task', id: taskId, projectId: projectId || undefined });
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not create the task.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open
      title="New task"
      onDismiss={() => {
        if (!submitting) onClose();
      }}
    >
      <form className="grid gap-3" onSubmit={handleSubmit}>
        <Field
          label="Task title"
          placeholder="Task title"
          value={title}
          onChange={setTitle}
          disabled={submitting}
          inputProps={{ autoFocus: true, required: true }}
        />
        <Field
          type="select"
          label="Workspace"
          placeholder="Select a workspace"
          value={destination?.id ?? ''}
          options={workspaces.map(({ id, name }) => ({ value: id, label: name }))}
          disabled={submitting || workspaces.length === 0}
          onChange={(id) => {
            if (id !== workspaceId) {
              setWorkspaceId(id);
              setProjectId('');
            }
          }}
        />
        <Field
          type="select"
          label="Project"
          value={projectIsValid ? projectId : ''}
          options={[
            { value: '', label: 'No project (Inbox)' },
            ...(projects ?? []).map(({ id, name }) => ({ value: id, label: name })),
          ]}
          disabled={submitting || !destination}
          onChange={setProjectId}
        />
        {!scope && projectResult.error && (
          <p role="alert" className="text-error text-label-sm">
            Could not load projects.{' '}
            <Button
              variant="quiet"
              onClick={() => refetchProjects({ requestPolicy: 'network-only' })}
            >
              Retry
            </Button>
          </p>
        )}
        {error && (
          <p role="alert" className="text-error text-label-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <Button type="submit" disabled={!canSubmit} busy={submitting} busyLabel="Creating…">
            Create
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
