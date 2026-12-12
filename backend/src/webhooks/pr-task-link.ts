import { isDisplayId } from './display-id-parser.js';
import {
  fetchPullRequest,
  getInstallationAccessToken,
  updatePullRequestBody,
} from './github-api.js';

/**
 * Orca keeps a link to the linked task at the top of each open PR's body,
 * between these markers, and puts it back when an edit removes or moves it.
 *
 * The block is found again by its markers and by its own link line, never by
 * position, so an edit that deletes one marker still leaves no duplicate.
 */
export const TASK_LINK_START = '<!-- orca-task-link -->';
export const TASK_LINK_END = '<!-- /orca-task-link -->';
const TASK_LINK_LABEL = '**Orca task:**';

/** Writes allowed per PR in one window, so a body GitHub keeps rewriting can't loop. */
const MAX_WRITES_PER_WINDOW = 5;
const WRITE_WINDOW_MS = 10 * 60 * 1000;
/** A failed sync is tried once more after this, in case GitHub was briefly unavailable. */
const RETRY_DELAY_MS = 30 * 1000;

/**
 * The block for `displayId`. Its link opens the backend's `/tasks/:displayId`
 * page, which offers the desktop app and the web app. `publicOrigin` has no
 * trailing slash.
 */
export function buildTaskLinkBlock(publicOrigin: string, displayId: string): string {
  const url = `${publicOrigin}/tasks/${encodeURIComponent(displayId)}`;
  return [TASK_LINK_START, `${TASK_LINK_LABEL} [${displayId}](${url})`, TASK_LINK_END].join('\n');
}

function normalizeNewlines(body: string): string {
  return body.replace(/\r\n?/g, '\n');
}

function isOwnLine(line: string): boolean {
  // Four spaces or a tab make an indented code block, which is an example.
  if (/^(?: {4}|\t)/.test(line)) return false;
  const trimmed = line.trim();
  if (trimmed === TASK_LINK_START || trimmed === TASK_LINK_END) return true;
  // The link line on its own, left behind when someone deleted only the markers.
  return (
    trimmed.startsWith(`${TASK_LINK_LABEL} [`) &&
    /\]\(https?:\/\/[^)\s]+\/tasks\/[^)\s]+\)$/.test(trimmed)
  );
}

/**
 * The body with every line of Orca's block removed, outside code blocks. Where a block stood
 * between two blank lines, one of them goes too, so removing it leaves the
 * spacing as it would be without it. Leading blank lines are dropped.
 */
export function removeTaskLinkBlock(body: string | null | undefined): string {
  const kept: string[] = [];
  let justRemoved = false;
  // The opening fence of the code block the line is in, so an example of the
  // block inside one is kept.
  let fence: string | null = null;
  for (const line of normalizeNewlines(body ?? '').split('\n')) {
    const opening: string | undefined =
      fence === null ? /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] : undefined;
    if (fence !== null) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
    } else if (opening) {
      fence = opening;
    } else if (isOwnLine(line)) {
      justRemoved = true;
      continue;
    }
    const previous = kept[kept.length - 1];
    if (justRemoved && line.trim() === '' && (previous === undefined || previous.trim() === '')) {
      justRemoved = false;
      continue;
    }
    justRemoved = false;
    kept.push(line);
  }
  while (kept.length > 0 && kept[0].trim() === '') kept.shift();
  return kept.join('\n');
}

/** The body with exactly one copy of `block` at the top and the rest left as it was. */
export function applyTaskLinkBlock(body: string | null | undefined, block: string): string {
  const rest = removeTaskLinkBlock(body);
  return rest.trim() === '' ? block : `${block}\n\n${rest}`;
}

const recentWrites = new Map<string, number[]>();

function takeWriteSlot(key: string, now: number): boolean {
  // Forget PRs with no write in the window, so the map stays small.
  for (const [other, times] of recentWrites) {
    if (times.every((t) => now - t >= WRITE_WINDOW_MS)) recentWrites.delete(other);
  }
  const times = (recentWrites.get(key) ?? []).filter((t) => now - t < WRITE_WINDOW_MS);
  if (times.length >= MAX_WRITES_PER_WINDOW) {
    recentWrites.set(key, times);
    return false;
  }
  times.push(now);
  recentWrites.set(key, times);
  return true;
}

/** Test-only: forget the write counts kept for the loop guard. */
export function __resetTaskLinkWriteLimitForTests(): void {
  recentWrites.clear();
}

type TaskLinkSyncResult = 'unchanged' | 'updated' | 'skipped-closed' | 'rate-limited' | 'failed';

interface SyncTaskLinkOptions {
  installationId: number;
  /** `owner/repo` */
  repository: string;
  number: number;
  /** The task to link, or null to take Orca's block out of the body. */
  displayId: string | null;
  publicOrigin: string;
  /**
   * The body as a webhook payload reported it. When it is already right,
   * no GitHub request is made, which is what ends the loop on Orca's own edit.
   */
  knownBody?: string | null;
}

/**
 * Brings Orca's task link block in a PR body up to date: adds it, moves it
 * back to the top, replaces a stale one, or removes it when `displayId` is
 * null. Reads the body from GitHub just before writing so it keeps edits made
 * since the webhook was sent. GitHub has no conditional write for PR bodies,
 * so an edit saved in the moment between that read and the write is lost.
 * Never throws: a failure is logged, reported and tried once more later.
 */
export async function syncPullRequestTaskLink(
  options: SyncTaskLinkOptions,
): Promise<TaskLinkSyncResult> {
  if (options.displayId !== null && !isDisplayId(options.displayId)) return 'failed';
  const result = await syncOnce(options);
  if (result === 'failed') {
    // The retry reads the body again, so it keeps any edit made meanwhile.
    setTimeout(() => {
      void syncOnce({ ...options, knownBody: undefined }).then((retried) => {
        if (retried === 'failed') {
          console.warn(
            `PR task link: ${options.repository}#${options.number} still failing; the next PR event tries again`,
          );
        }
      });
    }, RETRY_DELAY_MS).unref?.();
  }
  return result;
}

async function syncOnce(options: SyncTaskLinkOptions): Promise<TaskLinkSyncResult> {
  const { installationId, repository, number, displayId, publicOrigin, knownBody } = options;

  const nextBodyFor = (body: string | null | undefined) =>
    displayId === null
      ? removeTaskLinkBlock(body)
      : applyTaskLinkBlock(body, buildTaskLinkBlock(publicOrigin, displayId));

  if (knownBody !== undefined && normalizeNewlines(knownBody ?? '') === nextBodyFor(knownBody)) {
    return 'unchanged';
  }

  const [owner, repo] = repository.split('/');
  const label = `${repository}#${number}`;
  try {
    const token = await getInstallationAccessToken(installationId);
    const pr = await fetchPullRequest(owner, repo, number, token);
    if (pr.state !== 'open') return 'skipped-closed';
    const next = nextBodyFor(pr.body);
    if (normalizeNewlines(pr.body ?? '') === next) return 'unchanged';

    if (!takeWriteSlot(label, Date.now())) {
      console.warn(
        `PR task link: ${label} was rewritten ${MAX_WRITES_PER_WINDOW} times in ${WRITE_WINDOW_MS / 60000} minutes; leaving it until the window passes`,
      );
      return 'rate-limited';
    }

    await updatePullRequestBody(owner, repo, number, next, token);
    return 'updated';
  } catch (err) {
    console.warn(`PR task link: ${label} failed: ${err instanceof Error ? err.message : err}`);
    return 'failed';
  }
}
