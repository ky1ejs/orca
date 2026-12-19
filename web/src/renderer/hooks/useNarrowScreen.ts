import { useSyncExternalStore } from 'react';

/** Below Tailwind's `md` breakpoint: phones, and very narrow windows. */
const NARROW_QUERY = '(max-width: 767px)';

let query: MediaQueryList | undefined;

/** One shared MediaQueryList, made on first use. */
function mediaQuery(): MediaQueryList {
  query ??= window.matchMedia(NARROW_QUERY);
  return query;
}

function subscribe(onChange: () => void): () => void {
  const list = mediaQuery();
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

function isNarrow(): boolean {
  return mediaQuery().matches;
}

/**
 * True when the screen is too narrow for the sidebar to sit beside the
 * content, so the sidebar becomes a drawer behind a menu button.
 */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(subscribe, isNarrow, () => false);
}
