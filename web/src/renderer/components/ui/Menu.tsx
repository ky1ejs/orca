import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, Ref } from 'react';

type Item = { value: string; label: string; disabled?: boolean };
type ActionItem = Item & { destructive?: boolean };
type TriggerProps = {
  ref: Ref<HTMLButtonElement>;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  'aria-expanded': boolean;
  'aria-haspopup': 'menu' | 'listbox';
  'aria-controls'?: string;
  disabled?: boolean;
};

type MenuProps = {
  label: string;
  trigger: (props: TriggerProps) => ReactNode;
  onSelect: (value: string) => void;
  className?: string;
  disabled?: boolean;
} & (
  | { kind?: 'menu'; items: readonly ActionItem[]; value?: never }
  | { kind: 'listbox'; items: readonly Item[]; value: string }
);

export function Menu({ label, trigger, onSelect, className = '', disabled, ...props }: MenuProps) {
  const [open, setOpen] = useState(false);
  if (disabled && open) setOpen(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const initialIndex = useRef(0);
  const id = useId();
  const role = props.kind ?? 'menu';
  const items: readonly ActionItem[] =
    props.kind === 'listbox'
      ? props.items
      : [...props.items].sort((a, b) => Number(!!a.destructive) - Number(!!b.destructive));

  function itemButtons() {
    return [...(popupRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  }

  useLayoutEffect(() => {
    if (!open) return;
    const popup = popupRef.current;
    const root = rootRef.current;
    if (!popup || !root) return;

    function position() {
      if (!popup || !root) return;
      const anchor = root.getBoundingClientRect();
      const width = popup.offsetWidth;
      const edge = document.documentElement.clientWidth - 4;
      const start = anchor.left + width <= edge ? anchor.left : anchor.right - width;
      popup.style.left = `${Math.max(4, Math.min(start, edge - width)) - anchor.left}px`;
    }

    function onOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root?.contains(event.target)) {
        setOpen(false);
      }
    }

    position();
    const buttons = itemButtons();
    (buttons[initialIndex.current] ?? popup).focus();
    const layout = new ResizeObserver(position);
    layout.observe(root);
    layout.observe(popup);
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', onOutside, true);
    return () => {
      layout.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', onOutside, true);
    };
  }, [open]);

  function show(last = false) {
    if (disabled) return;
    const current =
      props.kind === 'listbox' ? items.findIndex((item) => item.value === props.value) : -1;
    initialIndex.current = last ? items.length - 1 : Math.max(current, 0);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  useLayoutEffect(() => {
    if (!open || document.activeElement !== document.body) return;
    const available = itemButtons().find((item) => item.getAttribute('aria-disabled') !== 'true');
    if (available) available.focus();
    else close();
  });

  function onPopupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = itemButtons();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      case 'Tab':
        // Keep default tab navigation relative to the trigger.
        close();
        return;
      case 'Home':
        next = buttons[0];
        break;
      case 'End':
        next = buttons.at(-1);
        break;
      case 'ArrowDown':
        next = buttons[(current + 1) % buttons.length];
        break;
      case 'ArrowUp':
        next = buttons[(current <= 0 ? buttons.length : current) - 1];
        break;
      default:
        if (
          event.key.length !== 1 ||
          event.key === ' ' ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        next = [...buttons.slice(current + 1), ...buttons.slice(0, current + 1)].find((button) =>
          button.textContent?.trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
        );
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <div
      className={`relative inline-block max-w-full ${className}`}
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {trigger({
        ref: triggerRef,
        disabled,
        'aria-haspopup': role,
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: () => (open ? close() : show()),
        onKeyDown: (event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show(event.key === 'ArrowUp');
          }
        },
      })}
      {open && (
        <div
          ref={popupRef}
          id={id}
          role={role}
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onPopupKeyDown}
          className="absolute top-full z-dropdown mt-1 w-max min-w-[min(12rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] animate-fade-in rounded-lg border border-edge bg-surface-overlay p-1 text-fg shadow-dropdown motion-reduce:animate-none"
        >
          {items.map((item) => {
            const selected = role === 'listbox' && item.value === props.value;
            return (
              <button
                key={item.value}
                type="button"
                role={role === 'menu' ? 'menuitem' : 'option'}
                aria-selected={role === 'listbox' ? selected : undefined}
                aria-disabled={item.disabled || undefined}
                tabIndex={-1}
                onClick={() => {
                  if (item.disabled) return;
                  close();
                  onSelect(item.value);
                }}
                className={`focus-ring flex min-h-9 w-full items-center gap-2 rounded-sm px-3 text-left text-body hover:bg-surface-hover focus:bg-surface-hover aria-disabled:opacity-50 touch:min-h-11 ${selected ? 'bg-surface-inset' : ''} ${item.destructive ? 'text-error' : ''}`}
              >
                <span className="min-w-0 break-words">{item.label}</span>
                {selected && (
                  <span className="ml-auto" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
