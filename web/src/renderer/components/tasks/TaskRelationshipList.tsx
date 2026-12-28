import { useState, memo } from 'react';
import { useClient } from 'urql';
import { Plus, LinkHorizontal, LoaderCircle } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import {
  type TaskQuery,
  TaskRelationshipDisplayType,
  TaskRelationshipType,
} from '../../graphql/__generated__/generated.js';
import { TaskSectionHeading } from './TaskSectionHeading.js';
import { TaskLinkRow } from './TaskLinkRow.js';
import { useCreateTaskRelationship, useRemoveTaskRelationship } from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { lookupTaskByDisplayId } from '../../utils/lookup-task.js';

type RelationshipItem = NonNullable<TaskQuery['task']>['relationships'][number];

interface TaskRelationshipListProps {
  relationships: RelationshipItem[];
  taskId: string;
  workspaceId: string;
  onMutate?: () => void;
}

const DISPLAY_TYPE_LABELS: Record<TaskRelationshipDisplayType, string> = {
  [TaskRelationshipDisplayType.Blocks]: 'Blocks',
  [TaskRelationshipDisplayType.BlockedBy]: 'Blocked by',
  [TaskRelationshipDisplayType.RelatesTo]: 'Relates to',
  [TaskRelationshipDisplayType.Duplicates]: 'Duplicates',
  [TaskRelationshipDisplayType.DuplicatedBy]: 'Duplicated by',
  [TaskRelationshipDisplayType.CreatedFrom]: 'Created from',
  [TaskRelationshipDisplayType.Created]: 'Created',
};

const DISPLAY_TYPE_ORDER: TaskRelationshipDisplayType[] = [
  TaskRelationshipDisplayType.BlockedBy,
  TaskRelationshipDisplayType.Blocks,
  TaskRelationshipDisplayType.RelatesTo,
  TaskRelationshipDisplayType.Duplicates,
  TaskRelationshipDisplayType.DuplicatedBy,
  TaskRelationshipDisplayType.CreatedFrom,
  TaskRelationshipDisplayType.Created,
];

const MANUAL_RELATIONSHIP_TYPES: { value: TaskRelationshipType; label: string }[] = [
  { value: TaskRelationshipType.Blocks, label: 'Blocks' },
  { value: TaskRelationshipType.RelatesTo, label: 'Relates to' },
  { value: TaskRelationshipType.Duplicates, label: 'Duplicates' },
];

function groupByDisplayType(
  relationships: RelationshipItem[],
): Map<TaskRelationshipDisplayType, RelationshipItem[]> {
  const groups = new Map<TaskRelationshipDisplayType, RelationshipItem[]>();
  for (const rel of relationships) {
    const dt = rel.displayType;
    const list = groups.get(dt) ?? [];
    list.push(rel);
    groups.set(dt, list);
  }
  return groups;
}

export const TaskRelationshipList = memo(function TaskRelationshipList({
  relationships,
  taskId,
  workspaceId,
  onMutate,
}: TaskRelationshipListProps) {
  const client = useClient();
  const { createTaskRelationship, fetching: creating } = useCreateTaskRelationship();
  const { removeTaskRelationship, fetching: removing } = useRemoveTaskRelationship();
  const [showForm, setShowForm] = useState(false);
  const [targetDisplayId, setTargetDisplayId] = useState('');
  const [type, setType] = useState<TaskRelationshipType>(TaskRelationshipType.RelatesTo);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async () => {
    setError(null);
    if (!targetDisplayId.trim()) return;
    if (!workspaceId) {
      setError('No workspace selected');
      return;
    }

    const lookup = await lookupTaskByDisplayId(client, targetDisplayId, workspaceId);
    if ('error' in lookup) {
      setError(lookup.error);
      return;
    }
    const targetTask = lookup.task;

    if (targetTask.id === taskId) {
      setError('Cannot create a relationship between a task and itself');
      return;
    }

    const result = await createTaskRelationship({
      sourceTaskId: taskId,
      targetTaskId: targetTask.id,
      type,
    });

    if (result.error) {
      setError(graphQLErrorMessage(result.error));
      return;
    }

    setTargetDisplayId('');
    setShowForm(false);
    onMutate?.();
  };

  const handleRemove = async (id: string) => {
    const result = await removeTaskRelationship(id);
    if (result.error) {
      setError(graphQLErrorMessage(result.error));
      return;
    }
    onMutate?.();
  };

  const handleCancel = () => {
    setShowForm(false);
    setTargetDisplayId('');
    setType(TaskRelationshipType.RelatesTo);
    setError(null);
  };

  const grouped = groupByDisplayType(relationships);

  return (
    <section>
      <TaskSectionHeading
        title="Relationships"
        count={relationships.length}
        action={
          !showForm && (
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="inline-flex items-center gap-1 text-fg-muted hover:text-fg text-label-md px-2 py-1 rounded-md hover:bg-surface-hover transition-colors"
            >
              <Plus className={iconSize.xs} />
              Add link
            </button>
          )
        }
      />
      {relationships.length > 0 && (
        <div className="space-y-3">
          {DISPLAY_TYPE_ORDER.filter((dt) => grouped.has(dt)).map((dt) => (
            <div key={dt}>
              <span className="text-fg-faint text-label-sm font-medium uppercase tracking-wider block mb-1.5">
                {DISPLAY_TYPE_LABELS[dt]}
              </span>
              <div className="space-y-1">
                {grouped.get(dt)!.map((rel) => (
                  <TaskLinkRow
                    key={rel.id}
                    task={rel.relatedTask}
                    onRemove={() => handleRemove(rel.id)}
                    removeDisabled={removing}
                    removeTitle="Remove relationship"
                    removeLabel={`Remove relationship with ${rel.relatedTask.displayId}`}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {showForm ? (
        <div className="mt-3">
          <div className="flex items-center gap-2">
            <LinkHorizontal className={`${iconSize.sm} text-fg-faint flex-shrink-0`} />
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TaskRelationshipType)}
              className="px-2 py-1.5 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm focus:outline-none focus:border-accent"
            >
              {MANUAL_RELATIONSHIP_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={targetDisplayId}
              onChange={(e) => setTargetDisplayId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd();
                if (e.key === 'Escape') handleCancel();
              }}
              placeholder="WORKSPACE-123"
              className="flex-1 px-3 py-1.5 bg-surface-inset border border-edge-control rounded-md text-fg text-body-sm placeholder-fg-faint focus:outline-none focus:border-accent"
              autoFocus
            />
            <button
              onClick={handleAdd}
              disabled={creating || !targetDisplayId.trim()}
              className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1"
            >
              {creating && <LoaderCircle className={`${iconSize.xs} animate-spin`} />}
              Add
            </button>
            <button
              onClick={handleCancel}
              className="px-3 py-1.5 bg-surface-hover hover:bg-surface-overlay text-fg text-label-md rounded-md transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : relationships.length === 0 ? (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="w-full mt-1 px-4 py-3 border border-dashed border-edge-subtle rounded-md text-fg-faint hover:text-fg-muted hover:border-edge text-label-md transition-colors inline-flex items-center justify-center gap-1.5"
        >
          <Plus className={iconSize.xs} />
          Add Relationship
        </button>
      ) : null}
      {error && <p className="text-error text-label-sm mt-2">{error}</p>}
    </section>
  );
});
