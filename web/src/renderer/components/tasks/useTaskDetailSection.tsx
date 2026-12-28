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
