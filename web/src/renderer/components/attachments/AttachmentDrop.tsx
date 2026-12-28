import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Upload } from 'lucide-react';
import { DropSlot } from '../ui/DropSlot.js';

interface Target {
  element: () => HTMLElement | null;
  change: (drag: Drag | null) => void;
  receive: (files: File[]) => void;
}
interface Drag {
  count: number | null;
}
const targets = new Set<Target>();
let active: Target | undefined;

export function slotsFor(drag: Drag | null) {
  return drag ? (drag.count ?? 1) : 0;
}

function highlight(next: Target | undefined, drag: Drag | null) {
  if (next !== active) {
    active?.change(null);
    active = next;
  }
  if (drag) next?.change(drag);
}

/** Install even on pages without a target so the browser cannot navigate to a dropped file. */
export function useWindowFileDrops() {
  useEffect(() => {
    let depth = 0;
    let cancelled = false;
    let leaveFrame = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');

    function clear() {
      cancelAnimationFrame(leaveFrame);
      highlight(undefined, null);
      depth = 0;
      cancelled = false;
    }

    function destination(event: DragEvent) {
      const element = event.target instanceof Element ? event.target : null;
      if (element?.closest('[data-testid="agent-terminal"], [aria-modal="true"]')) return undefined;
      const box = element?.closest('[data-file-composer]');
      return [...targets].find((target) => {
        const node = target.element();
        return node && (box ? box === node : !node.hasAttribute('data-file-composer'));
      });
    }

    function update(event: DragEvent) {
      const target = cancelled ? undefined : destination(event);
      const count = Array.from(event.dataTransfer?.items ?? []).filter(
        ({ kind }) => kind === 'file',
      ).length;
      highlight(target, { count: count || null });
      if (event.dataTransfer) event.dataTransfer.dropEffect = target ? 'copy' : 'none';
    }

    function enter(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      cancelAnimationFrame(leaveFrame);
      depth++;
      update(event);
    }

    function over(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      update(event);
    }

    function leave(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      // Children generate leave events too. Wait a frame before clearing the
      // destination so an adjacent enter can keep the current target lit.
      if (!depth || event.target === document) leaveFrame = requestAnimationFrame(clear);
    }

    function drop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const target = cancelled ? undefined : destination(event);
      const files = Array.from(event.dataTransfer?.files ?? []);
      clear();
      if (files.length) target?.receive(files);
    }

    function key(event: KeyboardEvent) {
      if (event.key === 'Escape' && (depth || active)) {
        cancelled = true;
        highlight(undefined, null);
      }
    }

    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('blur', clear);
    window.addEventListener('keydown', key);
    return () => {
      clear();
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('blur', clear);
      window.removeEventListener('keydown', key);
    };
  }, []);
}

export function useAttachmentDrop(
  ref: RefObject<HTMLElement | null>,
  receive: (files: File[]) => void,
  disabled = false,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const receiver = useRef(receive);
  useLayoutEffect(() => {
    receiver.current = receive;
  }, [receive]);
  useEffect(() => {
    if (disabled) return;
    const target: Target = {
      element: () => ref.current,
      change: (next) => setDrag((current) => (current?.count === next?.count ? current : next)),
      receive: (files) => receiver.current(files),
    };
    targets.add(target);
    return () => {
      targets.delete(target);
      if (active === target) active = undefined;
      setDrag(null);
    };
  }, [ref, disabled]);
  return drag;
}

export function AttachmentDropHighlight({
  target,
  drag,
  name,
}: {
  target: RefObject<HTMLElement | null>;
  drag: Drag | null;
  name: string;
}) {
  const [rect, setRect] = useState<DOMRect>();
  const visible = Boolean(drag);
  useLayoutEffect(() => {
    const node = target.current;
    if (!node || !visible) return;
    const initial = node.getBoundingClientRect();
    if (initial.top < 0 || initial.top >= window.innerHeight - 100) {
      node.scrollIntoView?.({ block: 'start' });
    }
    const measure = () => setRect(node.getBoundingClientRect());
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [target, visible]);
  if (!rect) return null;
  const { left, right, top, bottom } = rect;
  const cutout = `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px`;
  return createPortal(
    <div
      className={`pointer-events-none fixed inset-0 z-tooltip transition-opacity duration-150 motion-reduce:transition-none ${visible ? 'opacity-100' : 'opacity-0'}`}
      aria-hidden={!visible}
    >
      <div
        className="absolute inset-0 bg-surface/65"
        style={{
          clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${cutout}, 0 0)`,
        }}
      />
      <div
        className="absolute rounded-xl border-2 border-info shadow-[0_0_32px_var(--info-muted)]"
        style={{ left, top, width: rect.width, height: rect.height }}
      />
      <div
        role="status"
        className="absolute bottom-5 left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-info bg-surface-raised px-4 py-3 text-label-md text-fg shadow-modal"
      >
        <Upload aria-hidden="true" className="size-5 shrink-0 text-info" />
        <div className="min-w-0">
          <p>
            {drag?.count
              ? `Drop to attach ${drag.count} ${drag.count === 1 ? 'file' : 'files'}`
              : 'Drop to attach'}
          </p>
          <p className="truncate text-fg-muted">To {name}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ComposerDropSlots({ drag }: { drag: Drag | null }) {
  if (!drag) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: slotsFor(drag) }, (_, index) => (
        <div className="w-16" key={index}>
          <DropSlot breathing />
        </div>
      ))}
    </div>
  );
}
