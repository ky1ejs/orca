// Kept identical in backend/src/mcp/tools/ and web/src/shared/hooks/mcp-tools/;
// web/src/shared/hooks/mcp-tools.test.ts fails if the two copies differ.
//
// What the task and project tools send back, chosen so an agent pays only for
// the parts it asks for (docs/decisions/0023-lean-mcp-replies.md).

import { flagExternalTasks } from './helpers.js';

const PROJECT_CHECK_SELECTION = 'doneWhen { text met }';
const METADATA_SELECTION = 'metadata { key value }';
export const PROJECT_GOAL_SELECTION = `${PROJECT_CHECK_SELECTION} ${METADATA_SELECTION}`;

export function metadataInput(metadata?: Record<string, string | number | null>) {
  return (
    metadata &&
    Object.entries(metadata).map(([key, value]) => ({
      key,
      value: value === null ? null : String(value),
    }))
  );
}

/**
 * The parts of a task `get_task` can return, by name, with the GraphQL
 * selection each one reads. `id`, `displayId`, `isExternal` and `updatedAt`
 * always come back: the first two say which task it is, `isExternal` keeps the
 * untrusted-input notice on an external task, and `updatedAt` is what
 * `ifUpdatedAt` guards on.
 */
const TASK_FIELDS = {
  title: 'title',
  description: 'description',
  status: 'status',
  isBlocked: 'isBlocked',
  priority: 'priority',
  project: 'projectId project { id name defaultDirectory }',
  assignee: 'assignee { id name }',
  labels: 'labels { id name color }',
  pullRequests:
    'pullRequests { id number title url status reviewStatus repository headBranch draft }',
  relationships:
    'relationships { id displayType relatedTask { id displayId title status isExternal } }',
  blockingDecisions:
    'blockingDecisions { id displayId question title kind status decider { id name } }',
  parent: 'parent { id displayId title status isExternal }',
  subTasks: 'subTasks { id displayId title status isExternal }',
  attachments: 'attachments { id filename mimeType byteSize }',
  metadata: METADATA_SELECTION,
  createdAt: 'createdAt',
} as const;

export type TaskField = keyof typeof TASK_FIELDS;

export const TASK_FIELD_NAMES = Object.keys(TASK_FIELDS) as [TaskField, ...TaskField[]];

const TASK_IDENTITY = 'id displayId isExternal updatedAt';

/** What `get_task` returns with `summary`: every field but the description. */
export const TASK_SUMMARY_FIELDS = TASK_FIELD_NAMES.filter((name) => name !== 'description');

/** The GraphQL selection for a task with these fields, or all of them. */
export function taskSelection(fields: readonly TaskField[] = TASK_FIELD_NAMES): string {
  const wanted = new Set(fields);
  const parts = TASK_FIELD_NAMES.filter((name) => wanted.has(name)).map(
    (name) => TASK_FIELDS[name],
  );
  return [TASK_IDENTITY, ...parts].join(' ');
}

/**
 * Replaces `description` with its last `tail` characters, as `descriptionTail`,
 * and its full `descriptionLength`. With no `tail` the object comes back as it was.
 */
export function withDescriptionTail<T extends { description?: string | null }>(
  item: T,
  tail: number | undefined,
): Omit<T, 'description'> | T {
  if (tail === undefined) return item;
  const { description, ...rest } = item;
  return {
    ...rest,
    descriptionTail: description?.slice(-tail) ?? null,
    descriptionLength: description?.length ?? 0,
  };
}

/** An update input's keys, each with the part of the item it changes. */
type ReplyParts = Record<string, string>;

/**
 * What `update_task` returns by default: the task's identity, `isExternal` (so
 * an external task keeps its untrusted-input notice) and new `updatedAt`, then
 * one part for each input the call gave.
 */
const UPDATE_TASK_PARTS: ReplyParts = {
  title: 'title',
  description: 'description',
  descriptionAppend: 'description',
  status: 'status',
  priority: 'priority',
  projectId: 'projectId',
  assigneeId: 'assignee { id name }',
  labelIds: 'labels { id name }',
  parentId: 'parentId',
  metadata: METADATA_SELECTION,
};

/** What `create_task` returns: the new task with its description as `descriptionLength`. */
export const CREATE_TASK_SELECTION = `id displayId title description status priority projectId parentId isExternal
  assignee { id name }
  labels { id name color }
  updatedAt`;

/** What `update_task` returned before 0023, and returns with `full`. */
export const FULL_UPDATE_TASK_SELECTION = `id displayId title description status priority projectId parentId isExternal
  assignee { id name }
  labels { id name color }
  metadata { key value }
  updatedAt`;

const UPDATE_PROJECT_PARTS: ReplyParts = {
  name: 'name',
  description: 'description',
  descriptionAppend: 'description',
  defaultDirectory: 'defaultDirectory',
  initiativeId: 'initiativeId',
  done: 'completedAt',
  doneWhen: PROJECT_CHECK_SELECTION,
  metadata: METADATA_SELECTION,
};

export const FULL_UPDATE_PROJECT_SELECTION = `id name description defaultDirectory initiativeId completedAt updatedAt ${PROJECT_GOAL_SELECTION}`;

const UPDATE_INITIATIVE_PARTS: ReplyParts = {
  name: 'name',
  description: 'description',
};

export const FULL_UPDATE_INITIATIVE_SELECTION = 'id name description updatedAt';

function changedSelection(identity: string, parts: ReplyParts, input: object): string {
  const given = Object.entries(input)
    .filter(([key, value]) => value !== undefined && key in parts)
    .map(([key]) => parts[key]);
  return [identity, ...new Set(given)].join(' ');
}

/** The GraphQL selection for `update_task`'s reply to this input. */
export function updateTaskSelection(input: object): string {
  return changedSelection('id displayId isExternal updatedAt', UPDATE_TASK_PARTS, input);
}

export function updateProjectSelection(input: object): string {
  return changedSelection('id updatedAt', UPDATE_PROJECT_PARTS, input);
}

export function updateInitiativeSelection(input: object): string {
  return changedSelection('id updatedAt', UPDATE_INITIATIVE_PARTS, input);
}

export type UpdatedItem = {
  description?: string | null;
  metadata?: Array<{ key: string; value: string }>;
};

/**
 * Shapes an update's reply. A changed description comes back as its
 * `descriptionLength`, since the caller already has the text it sent, and
 * metadata as only the keys the call named, `null` for one it removed.
 */
export function presentUpdate(item: UpdatedItem, metadataKeys: readonly string[] = []) {
  const { description, metadata, ...rest } = item;
  return {
    ...rest,
    ...(description !== undefined && { descriptionLength: description?.length ?? 0 }),
    ...(metadata !== undefined && {
      metadata: metadataKeys.map((key) => ({
        key,
        value: metadata.find((entry) => entry.key === key)?.value ?? null,
      })),
    }),
  };
}

/** How `list_tasks`, `search_tasks` and `get_project` trim a list's tasks. */
export type TaskListOptions = { summary?: boolean; descriptionTail?: number };

/** The GraphQL selection for a list's tasks, without descriptions when they'd be dropped. */
export function taskListSelection({ summary, descriptionTail }: TaskListOptions): string {
  const description = summary && descriptionTail === undefined ? '' : 'description';
  return `id displayId title ${description} status isBlocked priority projectId parentId isExternal
    assignee { id name }
    labels { id name color }
    metadata { key value }
    pullRequests { number }
    createdAt updatedAt pullRequestsChangedAt`;
}

export type TaskListItem = {
  title: string;
  description?: string | null;
  projectId: string | null;
  status: string;
  labels: Array<{ id: string }>;
  metadata: Array<{ key: string; value: string }>;
  updatedAt: string;
  pullRequestsChangedAt: string | null;
};

/** When the task last changed, counting pull requests linked or unlinked. */
export function changedAt(task: TaskListItem): string {
  const { updatedAt, pullRequestsChangedAt } = task;
  return pullRequestsChangedAt && Date.parse(pullRequestsChangedAt) > Date.parse(updatedAt)
    ? pullRequestsChangedAt
    : updatedAt;
}

/** A list's tasks as returned: with `changedAt`, and only the ends of descriptions when asked. */
export function presentTasks(tasks: TaskListItem[], { descriptionTail }: TaskListOptions) {
  return flagExternalTasks(
    tasks.map((item) => {
      const { pullRequestsChangedAt: _, ...rest } = item;
      return withDescriptionTail({ ...rest, changedAt: changedAt(item) }, descriptionTail);
    }),
  );
}
