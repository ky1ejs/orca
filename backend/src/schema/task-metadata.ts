import type { Prisma, Task } from '../__generated__/prisma/client.js';
import type { MetadataEntryInput } from '../__generated__/graphql.js';
import { invalidInput } from './errors.js';
import { isDatabaseJsonString } from './json-string.js';

/**
 * Task and project metadata is a JSON object of client-defined string values.
 * Updates merge by key so two clients setting different keys keep both changes.
 */
export type TaskMetadata = Record<string, string>;

const MAX_KEYS = 50;
const MAX_VALUE_LENGTH = 2_000;
const KEY_PATTERN = /^[A-Za-z0-9_.:-]{1,100}$/;

type AuditChange = { field: string; oldValue: string | null; newValue: string | null };

/** The stored metadata. Only string values are kept, whatever the column holds. */
export function readMetadata(item: { metadata: Prisma.JsonValue }): TaskMetadata {
  const value = item.metadata;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The metadata as GraphQL entries, by key. */
export function metadataEntries(item: {
  metadata: Prisma.JsonValue;
}): Array<{ key: string; value: string }> {
  return Object.entries(readMetadata(item))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => ({ key, value }));
}

/** The entries to merge, checked: valid keys, each named once, values within the limit. */
export function checkMetadataInput(
  entries: readonly MetadataEntryInput[],
): Array<{ key: string; value: string | null }> {
  const seen = new Set<string>();
  return entries.map(({ key, value }) => {
    if (!KEY_PATTERN.test(key) || key === '__proto__') {
      throw invalidInput(
        `Metadata key "${key.slice(0, 100)}" must be 1 to 100 letters, digits and . _ : - characters, and not __proto__`,
      );
    }
    if (seen.has(key)) throw invalidInput(`Metadata key "${key}" is given more than once`);
    seen.add(key);
    if (value != null && value.length > MAX_VALUE_LENGTH) {
      throw invalidInput(
        `The value of metadata key "${key}" is longer than ${MAX_VALUE_LENGTH} characters`,
      );
    }
    if (value != null && !isDatabaseJsonString(value)) {
      throw invalidInput(
        `The value of metadata key "${key}" must be valid Unicode without NUL characters`,
      );
    }
    return { key, value: value ?? null };
  });
}

/**
 * How a metadata change reads in the audit log: `key=value`. Keys can't
 * contain `=`, so the first one ends the key.
 */
function formatMetadataChange(key: string, value: string): string {
  return `${key}=${value}`;
}

type CheckedEntries = ReturnType<typeof checkMetadataInput>;

/** Merge checked entries and produce one audit change per key that changed. */
export function mergeMetadata(
  current: TaskMetadata,
  entries: CheckedEntries,
  subject: 'task' | 'project',
): { metadata: TaskMetadata; changes: AuditChange[] } {
  // A Map, so a key such as "constructor" never reads a property every object has.
  const metadata = new Map(Object.entries(current));
  const changes: AuditChange[] = [];
  for (const { key, value } of entries) {
    const old = metadata.get(key) ?? null;
    if (old === value) continue;
    if (value === null) metadata.delete(key);
    else metadata.set(key, value);
    changes.push({
      field: 'metadata',
      oldValue: old === null ? null : formatMetadataChange(key, old),
      newValue: value === null ? null : formatMetadataChange(key, value),
    });
  }
  if (changes.length > 0 && metadata.size > MAX_KEYS) {
    throw invalidInput(`A ${subject} can have at most ${MAX_KEYS} metadata keys`);
  }
  return { metadata: Object.fromEntries(metadata), changes };
}

/** Call under lockForUpdate so the task stays current through the write. */
export async function mergeTaskMetadata(
  tx: Prisma.TransactionClient,
  taskId: string,
  entries: CheckedEntries,
): Promise<{ task: Task; changes: AuditChange[] }> {
  const current = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
  const { metadata, changes } = mergeMetadata(readMetadata(current), entries, 'task');
  if (changes.length === 0) return { task: current, changes };
  const task = await tx.task.update({
    where: { id: taskId },
    data: { metadata },
  });
  return { task, changes };
}
