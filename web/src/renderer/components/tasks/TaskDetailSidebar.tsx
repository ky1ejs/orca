import { useState, memo, type ReactNode } from 'react';
import { Trash, FolderOpen, GitBranch, Code, Pencil } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { TaskStatus, TaskPriority } from '../../graphql/__generated__/generated.js';
import type { UpdateTaskInput } from '../../graphql/__generated__/generated.js';
import { LabelBadge } from '../labels/LabelBadge.js';
import { LabelPicker } from '../labels/LabelPicker.js';
import { useWorktree } from '../../hooks/useWorktree.js';
import { useHasVscode } from '../../hooks/useHasVscode.js';
import { usePlatform } from '../../platform/usePlatform.js';
import { WorktreeSafetyBadge } from '../shared/WorktreeSafetyBadge.js';
import { RemoveWorktreeModal } from '../shared/RemoveWorktreeModal.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { ConfirmInPlace } from '../ui/ConfirmInPlace.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { IconButton } from '../ui/IconButton.js';
import { PropertyRow } from '../ui/PropertyRow.js';
import { BlockedTag } from './BlockedTag.js';
import { StatusChip } from './StatusChip.js';
import { PriorityChip } from './PriorityChip.js';
import { ProjectChip } from './ProjectChip.js';
import { AssigneeChip } from './AssigneeChip.js';

interface TaskDetailSidebarProps {
  task: {
    id: string;
    status: TaskStatus;
    isBlocked: boolean;
    priority: TaskPriority;
    projectId?: string | null;
    assignee?: { id: string; name: string } | null;
    labels: { id: string; name: string; color: string }[];
  };
  updateTask: (id: string, input: UpdateTaskInput) => Promise<unknown>;
  handleStatusChange: (status: TaskStatus) => Promise<void>;
  handleArchive: () => Promise<void>;
  workspaceProjects: { id: string; name: string }[];
  workspaceMembers: { user: { id: string; name: string } }[];
  currentWorkspaceId: string;
  projectDirectory: string | null;
  dirLoading: boolean;
  updateDirectory: (dir: string) => Promise<void>;
  children: ReactNode;
}

export const TaskDetailSidebar = memo(function TaskDetailSidebar({
  task,
  updateTask,
  handleStatusChange,
  handleArchive,
  workspaceProjects,
  workspaceMembers,
  currentWorkspaceId,
  projectDirectory,
  dirLoading,
  updateDirectory,
  children,
}: TaskDetailSidebarProps) {
  const platform = usePlatform();
  const [editingDirectory, setEditingDirectory] = useState('');
  const [isEditingDir, setIsEditingDir] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const { worktree, safety, loading: worktreeLoading, removeWorktree } = useWorktree(task.id);
  const hasVscode = useHasVscode();

  const saveDirectory = () => {
    void updateDirectory(editingDirectory.trim()).catch(() => {});
    setIsEditingDir(false);
  };

  return (
    <>
      <section className="order-1 min-w-0">
        <SectionHeading title="Properties" />
        <div className="space-y-1.5">
          <PropertyRow label="Status">
            <StatusChip status={task.status} onChange={handleStatusChange} />
            {task.isBlocked && <BlockedTag className="text-label-sm" />}
          </PropertyRow>
          <PropertyRow label="Priority">
            <PriorityChip
              priority={task.priority}
              onChange={(priority) => updateTask(task.id, { priority })}
            />
          </PropertyRow>
          <PropertyRow label="Project">
            <ProjectChip
              projectId={task.projectId}
              projects={workspaceProjects}
              onChange={(projectId) => updateTask(task.id, { projectId })}
            />
          </PropertyRow>
          <PropertyRow label="Assignee">
            <AssigneeChip
              assignee={task.assignee ?? null}
              members={workspaceMembers}
              onChange={(assigneeId) => updateTask(task.id, { assigneeId })}
              testId="assignee-select"
            />
          </PropertyRow>
          <PropertyRow label="Labels">
            <div className="flex items-center gap-1 flex-wrap">
              {task.labels.map((label) => (
                <LabelBadge
                  key={label.id}
                  name={label.name}
                  color={label.color}
                  onRemove={() =>
                    updateTask(task.id, {
                      labelIds: task.labels.filter((l) => l.id !== label.id).map((l) => l.id),
                    })
                  }
                />
              ))}
              {currentWorkspaceId && (
                <LabelPicker
                  workspaceId={currentWorkspaceId}
                  selectedLabelIds={task.labels.map((l) => l.id)}
                  onChange={(labelIds) => updateTask(task.id, { labelIds })}
                />
              )}
              {task.labels.length === 0 && !currentWorkspaceId && (
                <span className="text-fg-faint text-label-sm italic">No labels</span>
              )}
            </div>
          </PropertyRow>
        </div>
      </section>

      {children}

      <div className="order-9 min-w-0 space-y-4">
        {!worktreeLoading && worktree && (
          <div className="min-w-0">
            <SectionHeading title="Worktree" />
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 max-w-full bg-surface-inset border border-edge-subtle rounded-md px-2 py-1">
                <GitBranch className={`${iconSize.xs} text-fg-faint flex-shrink-0`} />
                <span className="text-fg text-code font-mono truncate" title={worktree.branch_name}>
                  {worktree.branch_name}
                </span>
              </div>
              <div className="flex items-center gap-1 group">
                <p
                  className="text-fg-muted text-code-sm font-mono truncate flex-1 min-w-0"
                  title={worktree.worktree_path}
                >
                  {worktree.worktree_path}
                </p>
                {platform.kind === 'electron' && (
                  <IconButton
                    onClick={() =>
                      void platform.orca.shell.openPath(worktree.worktree_path).catch(() => {})
                    }
                    icon={<FolderOpen />}
                    label="Open in Finder"
                  />
                )}
                {platform.kind === 'electron' && hasVscode && (
                  <IconButton
                    onClick={() =>
                      void platform.orca.shell.openInVscode(worktree.worktree_path).catch(() => {})
                    }
                    icon={<Code />}
                    label="Open in VS Code"
                  />
                )}
              </div>
              {safety && <WorktreeSafetyBadge safety={safety} />}
              <Button
                size="sm"
                variant="danger"
                icon={<Trash />}
                onClick={() => setConfirmRemove(true)}
              >
                Remove worktree
              </Button>
            </div>
          </div>
        )}

        {confirmRemove && worktree && (
          <RemoveWorktreeModal
            worktreePath={worktree.worktree_path}
            branchName={worktree.branch_name}
            onRemove={removeWorktree}
            onClose={() => setConfirmRemove(false)}
          />
        )}

        <div className="min-w-0 space-y-3">
          <div>
            <SectionHeading title="Project Directory" />
            {dirLoading ? (
              <p className="text-fg-faint text-body-sm">Loading...</p>
            ) : isEditingDir ? (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveDirectory();
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setIsEditingDir(false);
                }}
              >
                <Field
                  label="Directory path"
                  value={editingDirectory}
                  onChange={setEditingDirectory}
                  inputProps={{ autoFocus: true }}
                />
                <div className="flex gap-2">
                  <Button size="sm" type="submit">
                    Save
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setIsEditingDir(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : projectDirectory ? (
              <button
                type="button"
                onClick={() => {
                  setEditingDirectory(projectDirectory);
                  setIsEditingDir(true);
                }}
                className="group inline-flex items-center gap-1.5 max-w-full text-fg-muted hover:text-fg text-code font-mono transition-colors"
                title={projectDirectory}
              >
                <span className="truncate">{projectDirectory}</span>
                <Pencil
                  className={`${iconSize.xs} text-fg-faint opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0`}
                />
              </button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                icon={<FolderOpen />}
                onClick={() => {
                  setEditingDirectory('');
                  setIsEditingDir(true);
                }}
              >
                Set directory...
              </Button>
            )}
          </div>

          <ConfirmInPlace icon={<Trash />} question="Delete this task?" onConfirm={handleArchive}>
            Delete Task
          </ConfirmInPlace>
        </div>
      </div>
    </>
  );
});
