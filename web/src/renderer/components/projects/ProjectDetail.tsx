import { ImageDialog, downloadAttachment } from '../tasks/TaskAttachments.js';
import { ProjectAttachments } from './ProjectAttachments.js';
import { AttachmentKind } from '../../graphql/__generated__/generated.js';
import { useMemo, useState } from 'react';
import { useProject, useUpdateProject, useArchiveProject } from '../../hooks/useGraphQL.js';
import { useNavigation, useNameCurrentPage } from '../../navigation/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { TaskTable } from '../tasks/TaskTable.js';
import { ProjectDetailSkeleton } from '../layout/Skeleton.js';
import { ProjectActivityFeed } from '../activity/ProjectActivityFeed.js';
import { CommentsSection } from '../comments/CommentsSection.js';
import { DetailHeader } from '../layout/DetailHeader.js';
import { CollapsibleContent } from '../shared/CollapsibleContent.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';

interface ProjectDetailProps {
  projectId: string;
}

export function ProjectDetail({ projectId }: ProjectDetailProps) {
  const { data, fetching, error, refetch } = useProject(projectId);
  const { updateProject } = useUpdateProject();
  const { archiveProject } = useArchiveProject();
  const { navigate, goToParent } = useNavigation();
  const { workspace: workspaceData } = useWorkspaceData();
  const [openReference, setOpenReference] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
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

  const project = data?.project;
  const selected = project?.attachments.find(
    (a) => a.reference === openReference && a.kind === AttachmentKind.Image,
  );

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

  const handleArchive = async () => {
    await archiveProject(projectId);
    goToParent();
  };

  return (
    <div className="p-4 md:p-6">
      {editing ? (
        <div className="mb-6 p-4 bg-surface-raised rounded-lg border border-edge">
          <div className="space-y-3">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg text-body-sm focus:outline-none focus:border-edge-subtle"
              autoFocus
            />
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description (Markdown supported)"
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-subtle resize-y field-sizing-content min-h-24 max-h-[60vh]"
              rows={3}
            />
            <input
              type="text"
              value={defaultDirectory}
              onChange={(e) => setDefaultDirectory(e.target.value)}
              placeholder="Default directory (e.g., /Users/you/projects/my-app)"
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge-subtle font-mono"
            />
            <select
              value={initiativeId}
              onChange={(e) => setInitiativeId(e.target.value)}
              className="w-full px-3 py-2 bg-surface-inset border border-edge-subtle rounded-md text-fg text-body-sm focus:outline-none focus:border-edge-subtle"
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
          onEdit={startEditing}
          deleteQuestion="Delete this project?"
          onDelete={handleArchive}
        >
          {project.description && (
            <CollapsibleContent key={projectId} className="mt-4" toggleClassName="mt-1">
              <div
                onClickCapture={(event) => {
                  const link = event.target instanceof Element ? event.target.closest('a') : null;
                  const linked = link && project.attachments.find((a) => a.reference === link.href);
                  if (!linked) return;
                  event.preventDefault();
                  event.stopPropagation();
                  // A description embeds only images: a link to any other file
                  // downloads it, so it is never rendered.
                  if (linked.kind === AttachmentKind.Image) setOpenReference(linked.reference);
                  else void downloadAttachment(linked).catch(() => {});
                }}
              >
                <MarkdownRenderer content={project.description} />
              </div>
              {selected && (
                <ImageDialog attachment={selected} onClose={() => setOpenReference(null)} />
              )}
            </CollapsibleContent>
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

      <ProjectAttachments
        key={projectId}
        id={projectId}
        attachments={project.attachments}
        refresh={() => refetch({ requestPolicy: 'network-only' })}
      />
      <TaskTable
        projectId={projectId}
        tasks={project.tasks}
        onTaskClick={(task) =>
          navigate({
            view: 'task',
            id: task.id,
            projectId,
            projectName: project.name,
            taskName: task.title,
          })
        }
      />

      <div className="mt-8">
        <CommentsSection subject={{ kind: 'project', id: projectId }} />
      </div>

      <div className="mt-6">
        <ProjectActivityFeed projectId={projectId} />
      </div>
    </div>
  );
}
