import { normalizeDisplayId } from '../../shared/task-links.js';
import { getPlatform } from '../platform/usePlatform.js';

/**
 * Where the app is: one page, plus the names the breadcrumbs show for it.
 * Each page has an address (see `toPath`), so it can be linked to, reloaded
 * and reached with the browser's back and forward buttons.
 */

type ViewType =
  | 'home'
  | 'initiatives'
  | 'initiative'
  | 'projects'
  | 'project'
  | 'task'
  | 'my-tasks'
  | 'decisions'
  | 'decision'
  | 'worktrees'
  | 'settings';

const TASK_TABS = ['details', 'graph'] as const;

export type TaskTab = (typeof TASK_TABS)[number];

const SETTINGS_TABS = [
  'general',
  'members',
  'labels',
  'integrations',
  'apiKeys',
  'terminal',
  'appearance',
  'notifications',
  'daemon',
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface NavigationState {
  view: ViewType;
  /** The initiative, project or task's ID. A task opened from its address may have only a displayId until it's looked up. */
  id?: string;
  /** A task's or decision's display ID, such as ORCA-42 or ORCA-D3. Its address uses this when known. */
  displayId?: string;
  /** The task page's or settings page's tab. Left out for the first tab. */
  tab?: TaskTab | SettingsTab;
  projectId?: string;
  projectName?: string;
  initiativeName?: string;
  taskName?: string;
  fromView?: 'my-tasks';
}

export const HOME: NavigationState = { view: 'home' };

/** The entry with a first-tab `tab` left out, so `/tasks/X` and `/tasks/X/details` are one page. */
export function normalizeEntry(entry: NavigationState): NavigationState {
  if (entry.tab === undefined) return entry;
  const firstTab = entry.view === 'task' ? 'details' : entry.view === 'settings' ? 'general' : null;
  if (firstTab !== null && entry.tab !== firstTab) return entry;
  const rest = { ...entry };
  delete rest.tab;
  return rest;
}

/** Whether two task or decision entries name the same one, by ID or display ID. */
function sameItem(a: NavigationState, b: NavigationState): boolean {
  if (a.id && b.id) return a.id === b.id;
  if (a.displayId && b.displayId) return a.displayId === b.displayId;
  return false;
}

/** Whether two entries are the same page, so moving between them adds no history step. */
export function isSamePage(a: NavigationState, b: NavigationState): boolean {
  const x = normalizeEntry(a);
  const y = normalizeEntry(b);
  if (x.view !== y.view || x.tab !== y.tab) return false;
  if (x.view === 'task' || x.view === 'decision') return sameItem(x, y);
  return x.id === y.id;
}

/** A decision's display ID: a workspace slug, a hyphen, D and the number. Matches the backend's. */
const DECISION_DISPLAY_ID = /^[A-Z0-9][A-Z0-9-]*[A-Z0-9]-D\d+$/i;

/** The decision display ID upper-cased, or null when `value` isn't one. */
function normalizeDecisionDisplayId(value: string): string | null {
  return DECISION_DISPLAY_ID.test(value) ? value.toUpperCase() : null;
}

const enc = encodeURIComponent;

/**
 * The page's address under its workspace, such as `/orca/tasks/ORCA-42/graph`.
 * The workspace's home is `/orca/home`. The root `/orca` also opens Home.
 */
export function toPath(workspaceSlug: string, entry: NavigationState): string {
  const base = `/${enc(workspaceSlug)}`;
  const e = normalizeEntry(entry);
  switch (e.view) {
    case 'home':
      return `${base}/home`;
    case 'initiatives':
      return `${base}/initiatives`;
    case 'initiative':
      return e.id ? `${base}/initiatives/${enc(e.id)}` : `${base}/initiatives`;
    case 'projects':
      return `${base}/projects`;
    case 'project':
      return e.id ? `${base}/projects/${enc(e.id)}` : `${base}/projects`;
    case 'task': {
      const ref = e.displayId ?? e.id;
      if (!ref) return base;
      return `${base}/tasks/${enc(ref)}${e.tab ? `/${enc(e.tab)}` : ''}`;
    }
    case 'my-tasks':
      return `${base}/my-tasks`;
    case 'decisions':
      return `${base}/decisions`;
    case 'decision': {
      const ref = e.displayId ?? e.id;
      return ref ? `${base}/decisions/${enc(ref)}` : `${base}/decisions`;
    }
    case 'worktrees':
      return `${base}/worktrees`;
    case 'settings':
      return `${base}/settings${e.tab ? `/${enc(e.tab)}` : ''}`;
  }
}

interface ParsedLocation {
  /** The workspace the address names, or null for `/`. */
  workspaceSlug: string | null;
  entry: NavigationState;
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Reads a page from an address made by `toPath`. Anything it doesn't know opens the workspace's home. */
export function fromPath(path: string): ParsedLocation {
  const segments = path.split('/').filter(Boolean).map(decode);
  if (segments.some((s) => s === null) || segments.length === 0) {
    return { workspaceSlug: null, entry: HOME };
  }
  const [slug, section, ref, tab, ...extra] = segments as string[];
  const at = (entry: NavigationState): ParsedLocation => ({ workspaceSlug: slug, entry });
  if (extra.length > 0) return at(HOME);

  switch (section) {
    case undefined:
      return at(HOME);
    case 'home':
      return at(ref === undefined ? { view: 'home' } : HOME);
    case 'initiatives':
      if (tab !== undefined) return at(HOME);
      return at(ref ? { view: 'initiative', id: ref } : { view: 'initiatives' });
    case 'projects':
      if (tab !== undefined) return at(HOME);
      return at(ref ? { view: 'project', id: ref } : { view: 'projects' });
    case 'tasks': {
      if (!ref) return at(HOME);
      if (tab !== undefined && !(TASK_TABS as readonly string[]).includes(tab)) return at(HOME);
      const displayId = normalizeDisplayId(ref);
      const task: NavigationState = displayId
        ? { view: 'task', displayId }
        : { view: 'task', id: ref };
      return at(normalizeEntry(tab ? { ...task, tab: tab as TaskTab } : task));
    }
    case 'my-tasks':
      return at(ref === undefined ? { view: 'my-tasks' } : HOME);
    case 'decisions': {
      if (tab !== undefined) return at(HOME);
      if (!ref) return at({ view: 'decisions' });
      const displayId = normalizeDecisionDisplayId(ref);
      return at(displayId ? { view: 'decision', displayId } : { view: 'decision', id: ref });
    }
    case 'worktrees':
      return at(ref === undefined ? { view: 'worktrees' } : HOME);
    case 'settings':
      if (tab !== undefined) return at(HOME);
      if (ref === undefined) return at({ view: 'settings' });
      if (!(SETTINGS_TABS as readonly string[]).includes(ref)) return at({ view: 'settings' });
      return at(normalizeEntry({ view: 'settings', tab: ref as SettingsTab }));
    default:
      return at(HOME);
  }
}

/**
 * The web app keeps the page in the address's path. The desktop app loads
 * its page from a file, where only the part after `#` can change, so it
 * keeps the same path there instead.
 */
export type AddressMode = 'path' | 'hash';

/** The desktop app keeps the page after `#`; the web app keeps it in the path. */
export function defaultAddressMode(): AddressMode {
  return getPlatform().kind === 'electron' ? 'hash' : 'path';
}

/** The workspace slug the current address names, or null. */
export function readWorkspaceSlugFromAddress(): string | null {
  return fromPath(readPath(defaultAddressMode())).workspaceSlug;
}

export function readPath(mode: AddressMode): string {
  if (mode === 'hash') {
    const hash = window.location.hash.slice(1);
    return hash.startsWith('/') ? hash : '/';
  }
  return window.location.pathname;
}

/** The URL to give `history.pushState` for `path`. */
export function toUrl(mode: AddressMode, path: string, keepQuery = false): string {
  if (mode === 'hash') return `${window.location.pathname}${window.location.search}#${path}`;
  return keepQuery ? `${path}${window.location.search}${window.location.hash}` : path;
}
