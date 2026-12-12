import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  HOME,
  defaultAddressMode,
  fromPath,
  isSamePage,
  normalizeEntry,
  readPath,
  toPath,
  toUrl,
  type AddressMode,
  type NavigationState,
} from './routes.js';

export type { SettingsTab } from './routes.js';

interface NavigationContextValue {
  current: NavigationState;
  /** Opens a page, as a new step in the browser's history. Opening the page that's already open replaces it instead. */
  navigate: (state: NavigationState) => void;
  /** Swaps the page in place, with no history step, for example once a task's names have loaded. */
  replace: (state: NavigationState) => void;
  goToParent: () => void;
  canGoToParent: boolean;
  goBack: () => void;
  goForward: () => void;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

interface Position {
  entry: NavigationState;
  /** How many of the app's own history steps lie behind this one. */
  index: number;
}

/** What the app keeps in each browser history entry it makes. */
interface HistoryEntryState {
  orcaNav: Position;
}

function readHistoryState(state: unknown): Position | null {
  if (typeof state !== 'object' || state === null || !('orcaNav' in state)) return null;
  const nav = (state as HistoryEntryState).orcaNav;
  if (typeof nav?.index !== 'number' || typeof nav.entry?.view !== 'string') return null;
  return nav;
}

/** Keeps anything else in `history.state`, such as another library's keys. */
function withNav(entry: NavigationState, index: number): HistoryEntryState {
  const state: unknown = window.history.state;
  const others = typeof state === 'object' && state !== null ? state : {};
  return { ...others, orcaNav: { entry, index } };
}

function computeParent(current: NavigationState): NavigationState | null {
  switch (current.view) {
    case 'task':
      if (current.fromView === 'my-tasks') {
        return { view: 'my-tasks' };
      }
      return current.projectId
        ? { view: 'project', id: current.projectId, projectName: current.projectName }
        : HOME;
    case 'project':
    case 'initiative':
      return HOME;
    default:
      return null;
  }
}

interface NavigationProviderProps {
  children: ReactNode;
  /** The open workspace's slug, the first part of every address. Null until workspaces load. */
  workspaceSlug?: string | null;
  /** Called when back or forward lands on an address in another workspace. */
  onWorkspaceFromLocation?: (slug: string) => void;
  /** Where the page lives in the address. Defaults to the path on the web and the part after `#` in the desktop app. */
  addressMode?: AddressMode;
}

/**
 * Keeps the open page in the address bar and the browser's history: each
 * page gets its own address, back and forward move between pages, and a
 * reload or a pasted link opens the same page.
 */
export function NavigationProvider({
  children,
  workspaceSlug = null,
  onWorkspaceFromLocation,
  addressMode,
}: NavigationProviderProps) {
  const mode = addressMode ?? defaultAddressMode();

  const [position, setPositionState] = useState<Position>(() => {
    const saved = readHistoryState(window.history.state);
    if (saved) return saved;
    return { entry: fromPath(readPath(mode)).entry, index: 0 };
  });
  // Updated with the state, not on render, so effects that run before the next render see the new page.
  const positionRef = useRef(position);
  const setPosition = useCallback((next: Position) => {
    positionRef.current = next;
    setPositionState(next);
  }, []);
  const slugRef = useRef(workspaceSlug);
  slugRef.current = workspaceSlug;
  const onWorkspaceRef = useRef(onWorkspaceFromLocation);
  onWorkspaceRef.current = onWorkspaceFromLocation;

  /** The address for `entry`, in the open workspace, or in the one the address names until workspaces load. */
  const urlFor = useCallback(
    (entry: NavigationState) => {
      const slug = slugRef.current ?? fromPath(readPath(mode)).workspaceSlug;
      return toUrl(mode, slug ? toPath(slug, entry) : '/');
    },
    [mode],
  );

  // Record the first page in the entry the app loaded into, keeping its address and query.
  useEffect(() => {
    const { entry, index } = positionRef.current;
    window.history.replaceState(withNav(entry, index), '');
  }, []);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const saved = readHistoryState(event.state);
      const parsed = fromPath(readPath(mode));
      if (saved) {
        setPosition(saved);
      } else {
        // An entry the app didn't make, such as a hand-edited `#` address.
        setPosition({ entry: parsed.entry, index: 0 });
        window.history.replaceState(withNav(parsed.entry, 0), '');
      }
      if (parsed.workspaceSlug) onWorkspaceRef.current?.(parsed.workspaceSlug);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [mode, setPosition]);

  // When the workspace changes or first loads, put its slug in the address.
  useEffect(() => {
    if (!workspaceSlug) return;
    const path = toPath(workspaceSlug, positionRef.current.entry);
    if (path === readPath(mode)) return;
    window.history.replaceState(window.history.state, '', toUrl(mode, path, true));
  }, [workspaceSlug, mode]);

  const replace = useCallback(
    (state: NavigationState) => {
      const entry = normalizeEntry(state);
      const { index } = positionRef.current;
      window.history.replaceState(withNav(entry, index), '', urlFor(entry));
      setPosition({ entry, index });
    },
    [urlFor, setPosition],
  );

  const navigate = useCallback(
    (state: NavigationState) => {
      if (import.meta.env.DEV && state.view === 'task' && !state.projectId) {
        console.warn(
          '[Navigation] Navigating to task without projectId — breadcrumbs will be incomplete',
        );
      }
      const prev = positionRef.current;
      if (isSamePage(prev.entry, state)) {
        // Keep what's already known about the page, such as a task's display ID.
        replace({ ...prev.entry, ...state });
        return;
      }
      const entry = normalizeEntry(state);
      const index = prev.index + 1;
      window.history.pushState(withNav(entry, index), '', urlFor(entry));
      setPosition({ entry, index });
    },
    [replace, urlFor, setPosition],
  );

  const goToParent = useCallback(() => {
    const parent = computeParent(positionRef.current.entry);
    if (parent) navigate(parent);
  }, [navigate]);

  // Only step back within the app, never to the page that opened it.
  const goBack = useCallback(() => {
    if (positionRef.current.index > 0) window.history.back();
  }, []);

  const goForward = useCallback(() => {
    window.history.forward();
  }, []);

  const current = position.entry;
  const canGoToParent = computeParent(current) !== null;

  const value = useMemo(
    () => ({ current, navigate, replace, goToParent, canGoToParent, goBack, goForward }),
    [current, navigate, replace, goToParent, canGoToParent, goBack, goForward],
  );

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

/**
 * Once a page's data loads, adds what the address doesn't carry, such as a
 * task's display ID and the breadcrumbs' names, without a history step.
 * Pass null until the data has loaded; keep `names` stable with `useMemo`.
 */
export function useNameCurrentPage(names: Partial<NavigationState> | null): void {
  const { current, replace } = useNavigation();
  useEffect(() => {
    if (!names) return;
    const keys = Object.keys(names) as (keyof NavigationState)[];
    if (keys.every((key) => current[key] === names[key])) return;
    replace({ ...current, ...names });
  }, [names, current, replace]);
}

export function useNavigation(): NavigationContextValue {
  const ctx = useContext(NavigationContext);
  if (!ctx) {
    throw new Error('useNavigation must be used within a NavigationProvider');
  }
  return ctx;
}
