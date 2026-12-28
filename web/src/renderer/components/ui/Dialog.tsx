import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { IconButton } from './IconButton.js';

interface DialogProps {
  open: boolean;
  title: string;
  onDismiss: () => void;
  children: ReactNode;
  actions?: ReactNode;
}

export function Dialog({ open, title, onDismiss, children, actions }: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      className="fathom-dialog fixed inset-0 z-modal m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100%-2rem),32rem)] overflow-auto overscroll-contain rounded-xl border border-edge bg-surface-overlay p-5 text-fg shadow-modal backdrop:z-modal-backdrop backdrop:bg-surface/70"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="min-w-0 break-words text-heading-md">
          {title}
        </h2>
        <IconButton label="Close dialog" icon={<X />} onClick={onDismiss} />
      </div>
      {children}
      {actions && <div className="mt-5 flex flex-wrap justify-end gap-2">{actions}</div>}
    </dialog>
  );
}
