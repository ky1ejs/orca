import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';

/**
 * How tall collapsed content is, in rem: about ten lines of body text, or
 * seven on a narrow screen, so the rest of the page still shows on a phone.
 */
export const COLLAPSED_HEIGHT_REM = { narrow: 12, wide: 18 };

/** The `md` breakpoint, from which the wider limit applies. */
const WIDE_QUERY = '(min-width: 48rem)';

/**
 * Content collapses only when at least this much more would be hidden, so
 * "Show more" never opens to reveal a line or two.
 */
export const MIN_HIDDEN_REM = 6;

/** The fade over the last lines of collapsed content, so it reads as cut off. */
const FADE_REM = 4;
const FADE = `linear-gradient(to bottom, black calc(100% - ${FADE_REM}rem), transparent)`;

/** Whether content this tall should start collapsed to `limitRem`. */
export function shouldCollapse(contentHeightPx: number, remPx: number, limitRem: number): boolean {
  return contentHeightPx > (limitRem + MIN_HIDDEN_REM) * remPx;
}

function remInPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

interface CollapsibleContentProps {
  children: ReactNode;
  collapseHeight?: { narrow: number; wide: number } | null;
  className?: string;
  /** Classes for the row that holds the Show more button, to line it up with the content. */
  toggleClassName?: string;
  /**
   * Set these to keep the open or closed state outside, so it survives the
   * content unmounting, as a description does while it is edited.
   */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}

/**
 * Long content, such as a description, shown as its first lines with a Show
 * more button, so it doesn't push the rest of the page down. Short content
 * shows in full with no button. Give it a `key` per entity, so a new page
 * starts collapsed, or pass `expanded` and `onExpandedChange`.
 */
export function CollapsibleContent({
  children,
  collapseHeight = COLLAPSED_HEIGHT_REM,
  className = '',
  toggleClassName = '',
  expanded: expandedProp,
  onExpandedChange,
}: CollapsibleContentProps) {
  const frameId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [limitRem, setLimitRem] = useState(COLLAPSED_HEIGHT_REM.wide);
  const [expandedState, setExpandedState] = useState(false);
  const expanded = expandedProp ?? expandedState;
  const setExpanded = (next: boolean) => {
    setExpandedState(next);
    onExpandedChange?.(next);
  };
  const collapsing = useRef(false);
  const revealOnOpen = useRef<Element | null>(null);
  const collapsed = long && !expanded;

  // Measure the content, not the frame, so its full height is known while
  // collapsed, and again whenever it changes size (an edit, a wider or
  // narrower window, which can also change the limit).
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !collapseHeight) {
      setLong(false);
      return;
    }
    const measure = () => {
      const limit = window.matchMedia(WIDE_QUERY).matches
        ? collapseHeight.wide
        : collapseHeight.narrow;
      setLimitRem(limit);
      setLong(shouldCollapse(content.offsetHeight, remInPx(), limit));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [collapseHeight]);

  // Opened by focus: the browser scrolled the clipped frame, not the page,
  // to the focused element, so scroll the page to it now that it shows.
  useLayoutEffect(() => {
    const target = revealOnOpen.current;
    revealOnOpen.current = null;
    if (expanded && target) target.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  // After Show less, bring the content back into view if its top has
  // scrolled away, rather than leave the reader further down the page.
  useLayoutEffect(() => {
    if (!collapsing.current) return;
    collapsing.current = false;
    const frame = frameRef.current;
    if (!frame) return;
    const headerHeight =
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    if (frame.getBoundingClientRect().top < headerHeight) frame.scrollIntoView({ block: 'start' });
  }, [expanded]);

  const toggle = () => {
    if (expanded) collapsing.current = true;
    setExpanded(!expanded);
  };

  return (
    <div className={className}>
      <div
        id={frameId}
        ref={frameRef}
        data-testid="collapsible-content"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={collapsed ? 'overflow-hidden' : undefined}
        style={
          collapsed
            ? { maxHeight: `${limitRem}rem`, maskImage: FADE, WebkitMaskImage: FADE }
            : undefined
        }
        // A link reached with Tab under the fade or below the cut would be
        // hidden, so show it all. Something that starts higher up, such as a
        // clickable wrapper around the whole content, leaves it collapsed.
        onFocus={(event) => {
          if (!collapsed || !frameRef.current) return;
          const visibleBottom =
            frameRef.current.getBoundingClientRect().bottom - FADE_REM * remInPx();
          if (event.target.getBoundingClientRect().top > visibleBottom) {
            frameRef.current.scrollTop = 0;
            revealOnOpen.current = event.target;
            setExpanded(true);
          }
        }}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {long && (
        <div className={toggleClassName}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={frameId}
            onClick={toggle}
            className="tap-target inline-flex items-center gap-1 rounded-sm text-label-md text-fg-muted hover:text-fg transition-colors focus-ring"
          >
            {expanded ? (
              <ChevronUp className={iconSize.sm} aria-hidden />
            ) : (
              <ChevronDown className={iconSize.sm} aria-hidden />
            )}
            {expanded ? 'Show less' : 'Show more'}
          </button>
        </div>
      )}
    </div>
  );
}
