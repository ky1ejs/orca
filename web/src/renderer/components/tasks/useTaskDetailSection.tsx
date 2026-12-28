import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Move the same section between two slots so the DOM order can change without
 * remounting the editor or composer. Both slots stay attached during resize. */
export function useTaskDetailSection(wide: boolean, taskId: string | null) {
  const desktopSlot = useRef<HTMLDivElement>(null);
  const phoneSlot = useRef<HTMLDivElement>(null);
  const [container] = useState(() => document.createElement('div'));
  const moving = useRef(false);

  useLayoutEffect(() => {
    if (!taskId) return;
    const slot = (wide ? desktopSlot : phoneSlot).current;
    if (!slot || slot === container.parentElement) return;

    const active = document.activeElement;
    const focused = active instanceof HTMLElement && container.contains(active) ? active : null;
    moving.current = true;
    slot.appendChild(container);
    // Moving an attached node can blur its editor. Keep focus and suppress the
    // transient blur so resizing does not submit the description draft.
    if (focused && focused !== document.activeElement) focused.focus({ preventScroll: true });
    moving.current = false;
    if (!focused) return;

    // Match the document's scroll padding so the header and footer do not
    // cover the editor, even when its bounds are inside the viewport.
    const root = document.documentElement;
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(root);
    const top = Number.parseFloat(scrollPaddingTop) || 0;
    const bottom = root.clientHeight - (Number.parseFloat(scrollPaddingBottom) || 0);
    const bounds = focused.getBoundingClientRect();
    if (bounds.top < top || bounds.bottom > bottom) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  }, [container, taskId, wide]);

  return {
    desktopSlot,
    phoneSlot,
    render: (children: ReactNode) =>
      createPortal(
        <div
          onBlurCapture={(event) => {
            if (moving.current) event.stopPropagation();
          }}
        >
          {children}
        </div>,
        container,
      ),
  };
}
