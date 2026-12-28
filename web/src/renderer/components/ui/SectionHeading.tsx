import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

type SectionHeadingProps = {
  title: string;
  count?: number;
  action?: ReactNode;
  id?: string;
} & (
  | { storageKey?: never; children?: never; defaultExpanded?: never }
  | { storageKey: string; children: ReactNode; defaultExpanded?: boolean }
);

export function SectionHeading(props: SectionHeadingProps) {
  return <SectionHeadingContent key={props.storageKey} {...props} />;
}

function SectionHeadingContent({
  title,
  count,
  action,
  id,
  storageKey,
  children,
  defaultExpanded = true,
}: SectionHeadingProps) {
  const contentId = useId();
  const preferenceKey = storageKey ? `fathom-section:${storageKey}` : undefined;
  const collapsible = Boolean(preferenceKey && children && count !== 0);
  const [expanded, setExpanded] = useState(() => {
    if (!preferenceKey) return defaultExpanded;
    try {
      const saved = localStorage.getItem(preferenceKey);
      return saved === null ? defaultExpanded : saved === 'expanded';
    } catch {
      return defaultExpanded;
    }
  });

  function toggle() {
    setExpanded(!expanded);
    if (preferenceKey) {
      try {
        localStorage.setItem(preferenceKey, expanded ? 'collapsed' : 'expanded');
      } catch {
        // The section can still be toggled when storage is unavailable.
      }
    }
  }

  const Chevron = expanded ? ChevronDown : ChevronRight;
  const label = (
    <>
      <span>{title}</span>
      {!!count && <span className="text-label-sm text-fg-muted">{count}</span>}
    </>
  );

  return (
    <>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-2 border-b border-edge pb-2">
        <h2 id={id} className="flex min-w-0 items-baseline gap-2 text-heading-sm text-fg">
          {collapsible ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={contentId}
              onClick={toggle}
              className="focus-ring flex min-h-8 items-center gap-2 rounded-sm text-left touch:min-h-11"
            >
              <Chevron aria-hidden="true" className="size-4 shrink-0 text-fg-secondary" />
              {label}
            </button>
          ) : (
            label
          )}
        </h2>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children && (
        <div id={contentId} hidden={collapsible && !expanded}>
          {children}
        </div>
      )}
    </>
  );
}
