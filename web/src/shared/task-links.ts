/** Links that open a task: `orca://task/ORCA-42`. */
export const TASK_LINK_PREFIX = 'orca://task/';

/**
 * A whole display ID: a workspace slug (letters, digits and hyphens), a
 * hyphen and the task number. Matches the backend's `isDisplayId`.
 */
const WHOLE_DISPLAY_ID = /^[A-Z0-9][A-Z0-9-]*[A-Z0-9]-\d+$/i;

/** The display ID upper-cased, or null when `value` isn't one. */
export function normalizeDisplayId(value: string): string | null {
  return WHOLE_DISPLAY_ID.test(value) ? value.toUpperCase() : null;
}
