/**
 * `orca://task/<DISPLAY-ID>` opens a task. A PR's task link page hands the
 * desktop app these links. The ID waits here until the renderer takes it, so
 * a link that starts the app opens the task once the app has signed in.
 */

import { normalizeDisplayId } from '../shared/task-links.js';

let pendingDisplayId: string | null = null;

/** The display ID in an `orca://task/` link, upper-cased, or null for any other URL. */
export function parseTaskLink(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'orca:' || parsed.hostname !== 'task') return null;
    return normalizeDisplayId(decodeURIComponent(parsed.pathname.replace(/^\/+/, '')));
  } catch {
    return null;
  }
}

export function setPendingTaskLink(displayId: string): void {
  pendingDisplayId = displayId;
}

/** Returns the waiting display ID and clears it, so each link opens its task once. */
export function takePendingTaskLink(): string | null {
  const displayId = pendingDisplayId;
  pendingDisplayId = null;
  return displayId;
}
