import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useImperativeHandle, useState, type ReactNode, type Ref } from 'react';

type SectionHeadingProps = {
  title: string;
  count?: number;
  showZero?: boolean;
  action?: ReactNode;
  id?: string;
} & (
  | {
      storageKey?: never;
      children?: never;
      defaultExpanded?: never;
      reveal?: never;
      unmountCollapsed?: never;
      expandRef?: never;
    }
  | {
      storageKey: string;
      children: ReactNode;
      defaultExpanded?: boolean;
      reveal?: boolean;
      unmountCollapsed?: boolean;
      expandRef?: Ref<{ expand: () => void }>;
    }
);

export function SectionHeading(props: SectionHeadingProps) {
  return <SectionHeadingContent key={props.storageKey} {...props} />;
}

function SectionHeadingContent({
  title,
  count,
  showZero,
  action,
  id,
  storageKey,
  children,
  defaultExpanded = true,
  reveal,
  unmountCollapsed,
  expandRef,
}: SectionHeadingProps) {
  const contentId = useId();
  const preferenceKey = storageKey ? `fathom-section:${storageKey}` : undefined;
  const collapsible = Boolean(preferenceKey && children && (count !== 0 || reveal));
  const [expanded, setExpanded] = useState(() => {
    if (!preferenceKey) return defaultExpanded;
    try {
      const saved = localStorage.getItem(preferenceKey);
      return saved === null ? defaultExpanded : saved === 'expanded';
    } catch {
      return defaultExpanded;
    }
  });

  function persistExpanded(next: boolean) {
    setExpanded(next);
    if (preferenceKey) {
      try {
        localStorage.setItem(preferenceKey, next ? 'expanded' : 'collapsed');
      } catch {
        // The section can still be toggled when storage is unavailable.
      }
    }
  }

  useImperativeHandle(expandRef, () => ({ expand: () => persistExpanded(true) }));
  const open = Boolean(reveal || expanded);
  const Chevron = open ? ChevronDown : ChevronRight;
  const label = (
    <>
      <span className="font-semibold">{title}</span>{' '}
      {(showZero ? count !== undefined : !!count) && (
        <span className="text-label-sm text-fg-muted">{count}</span>
      )}
    </>
  );

  return (
    <>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-2 border-b border-edge pb-2">
        <h2 id={id} className="flex min-w-0 items-baseline gap-2 text-heading-sm text-fg">
          {collapsible ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              onClick={() => persistExpanded(!expanded)}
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
        <div id={contentId} hidden={collapsible && !open}>
          {(!unmountCollapsed || open || !collapsible) && children}
        </div>
      )}
    </>
  );
}
