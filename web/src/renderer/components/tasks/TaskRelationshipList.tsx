import { useState, memo } from 'react';
import { useClient } from 'urql';
import { Plus } from 'lucide-react';
import {
  type TaskQuery,
  TaskRelationshipDisplayType,
  TaskRelationshipType,
} from '../../graphql/__generated__/generated.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { TaskLinkRow } from './TaskLinkRow.js';
import { useCreateTaskRelationship, useRemoveTaskRelationship } from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { isTerminalStatus } from '../../utils/task-status.js';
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
  TaskRelationshipDisplayType.Blocks,
  TaskRelationshipDisplayType.BlockedBy,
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
    setError(null);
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
    <section className="min-w-0">
      <SectionHeading
        title="Relationships"
        count={relationships.length}
        action={
          !showForm && (
            <Button size="sm" variant="quiet" icon={<Plus />} onClick={() => setShowForm(true)}>
              Add link
            </Button>
          )
        }
      />
      {relationships.length ? (
        <div className="space-y-3">
          {DISPLAY_TYPE_ORDER.map((displayType) => {
            const links = grouped.get(displayType);
            if (!links) return null;

            const allClosed =
              displayType === TaskRelationshipDisplayType.BlockedBy &&
              links.every(({ relatedTask }) => isTerminalStatus(relatedTask.status));

            return (
              <div key={displayType}>
                <div className="mb-1.5 flex items-baseline gap-2 text-label-sm">
                  <h3 className="font-medium text-fg-secondary">
                    {DISPLAY_TYPE_LABELS[displayType]}
                  </h3>
                  {allClosed && <span className="text-success">All closed</span>}
                </div>
                <ul className="space-y-1">
                  {links.map((rel) => (
                    <li key={rel.id}>
                      <TaskLinkRow
                        task={rel.relatedTask}
                        fullTitle
                        onRemove={() => void handleRemove(rel.id)}
                        removeDisabled={removing}
                        removeLabel={`Remove relationship with ${rel.relatedTask.displayId}`}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
        !showForm && <p className="text-body-sm text-fg-muted">No relationships.</p>
      )}
      {showForm && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!creating) void handleAdd();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') handleCancel();
          }}
        >
          <Field
            label="Relationship type"
            type="select"
            value={type}
            options={MANUAL_RELATIONSHIP_TYPES}
            onChange={(value) => setType(value as TaskRelationshipType)}
          />
          <Field
            label="Task ID"
            value={targetDisplayId}
            onChange={setTargetDisplayId}
            placeholder="WORKSPACE-123"
            inputProps={{ autoFocus: true }}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              busy={creating}
              busyLabel="Adding…"
              disabled={!targetDisplayId.trim()}
            >
              Add
            </Button>
            <Button size="sm" variant="quiet" onClick={handleCancel}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-2 text-label-sm text-error">
          {error}
        </p>
      )}
    </section>
  );
});
