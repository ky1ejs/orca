import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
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

/** Before Home became the default, app and workspace roots saved an Initiatives entry. */
function restorePosition(saved: Position, path: string): Position {
  if (saved.entry.view === 'initiatives' && (path === '/' || /^\/[^/]+\/?$/.test(path))) {
    return { ...saved, entry: HOME };
  }
  return saved;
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
        : { view: 'initiatives' };
    case 'decision':
      return { view: 'decisions' };
    case 'project':
    case 'initiative':
      return { view: 'initiatives' };
    default:
      return null;
  }
}

interface NavigationProviderProps {
  children: ReactNode;
  /** The open workspace's slug, the first part of every address. Null until workspaces load. */
  workspaceSlug?: string | null;
  /**
   * Called when back or forward lands on an address in another workspace.
   * Returns false when the user can't open that workspace, and the app goes to the open workspace's home.
   */
  onWorkspaceFromLocation?: (slug: string) => boolean;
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
    const path = readPath(mode);
    if (saved) return restorePosition(saved, path);
    return { entry: fromPath(path).entry, index: 0 };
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

  // A page opened by navigate starts at its top once it has rendered. Back
  // and forward leave the scroll position to the browser, which restores it.
  const openAtTopRef = useRef(false);
  useLayoutEffect(() => {
    if (!openAtTopRef.current) return;
    openAtTopRef.current = false;
    (document.scrollingElement ?? document.documentElement).scrollTop = 0;
  }, [position]);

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
      const current = positionRef.current;
      const saved = readHistoryState(event.state);
      const namesPage = mode === 'path' || window.location.hash.startsWith('#/');
      const path = readPath(mode);
      const parsed = fromPath(path);
      if (!saved && (!namesPage || isSamePage(current.entry, parsed.entry))) {
        // A link to a spot on the same page, such as a footnote. Stay on the page,
        // and in the desktop app put its address back so a reload still opens it.
        const index = current.index + 1;
        const url = namesPage ? undefined : urlFor(current.entry);
        window.history.replaceState(withNav(current.entry, index), '', url);
        setPosition({ entry: current.entry, index });
        return;
      }
      if (parsed.workspaceSlug && parsed.workspaceSlug !== slugRef.current) {
        if (onWorkspaceRef.current?.(parsed.workspaceSlug) === false) {
          // A workspace this user can't open, or a slug that has since been renamed.
          const index = saved?.index ?? current.index + 1;
          window.history.replaceState(withNav(HOME, index), '', urlFor(HOME));
          setPosition({ entry: HOME, index });
          return;
        }
      }
      if (saved) {
        const restored = restorePosition(saved, path);
        if (restored !== saved) {
          const slug = parsed.workspaceSlug ?? slugRef.current;
          window.history.replaceState(
            withNav(restored.entry, restored.index),
            '',
            slug ? toUrl(mode, toPath(slug, restored.entry), true) : undefined,
          );
        }
        setPosition(restored);
      } else {
        // An entry the app didn't make, such as a hand-edited `#` address.
        const index = current.index + 1;
        setPosition({ entry: parsed.entry, index });
        window.history.replaceState(withNav(parsed.entry, index), '');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [mode, setPosition, urlFor]);

  // When the workspace changes or first loads, put its slug in the address.
  const previousSlugRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousSlugRef.current;
    previousSlugRef.current = workspaceSlug;
    if (!workspaceSlug) return;
    const named = fromPath(readPath(mode)).workspaceSlug;
    if (previous === null && named && named !== workspaceSlug) {
      // The address named a workspace this user can't open, so the app opened another one.
      const { index } = positionRef.current;
      window.history.replaceState(
        withNav(HOME, index),
        '',
        toUrl(mode, toPath(workspaceSlug, HOME), true),
      );
      setPosition({ entry: HOME, index });
      return;
    }
    const path = toPath(workspaceSlug, positionRef.current.entry);
    if (path === readPath(mode)) return;
    window.history.replaceState(window.history.state, '', toUrl(mode, path, true));
  }, [workspaceSlug, mode, setPosition]);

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
      openAtTopRef.current = true;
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
