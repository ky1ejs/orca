import { useEffect, useRef, useState, type ReactNode } from 'react';

interface ConfirmDeleteButtonProps {
  /** The button's content before it is pressed, such as an icon and "Delete". */
  children: ReactNode;
  /** The trigger button's classes. */
  className: string;
  /** Asked once the button is pressed, such as "Delete this project?". */
  question: string;
  onConfirm: () => void | Promise<void>;
}

/**
 * A delete button that asks before it acts, in place: one press shows the
 * question with Delete and Cancel. A single tap on a phone, or a stray click,
 * no longer deletes anything.
 */
export function ConfirmDeleteButton({
  children,
  className,
  question,
  onConfirm,
}: ConfirmDeleteButtonProps) {
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hasAsked = useRef(false);

  // After Cancel, or a delete that failed, put focus back on the button, which
  // is a new element by then, so keyboard users don't land on the page body.
  useEffect(() => {
    if (asking) hasAsked.current = true;
    else if (hasAsked.current) triggerRef.current?.focus();
  }, [asking]);

  if (!asking) {
    return (
      <button ref={triggerRef} type="button" onClick={() => setAsking(true)} className={className}>
        {children}
      </button>
    );
  }

  return (
    <span role="group" aria-label={question} className="inline-flex flex-wrap items-center gap-2">
      <span className="text-body-sm text-fg-muted">{question}</span>
      <button
        type="button"
        disabled={deleting}
        onClick={async () => {
          setDeleting(true);
          try {
            await onConfirm();
          } finally {
            setDeleting(false);
            setAsking(false);
          }
        }}
        className="tap-target px-3 py-1.5 bg-error-muted hover:bg-error-strong text-error text-label-md rounded-md transition-colors disabled:opacity-50"
      >
        {deleting ? 'Deleting…' : 'Delete'}
      </button>
      <button
        type="button"
        autoFocus
        onClick={() => setAsking(false)}
        className="tap-target px-3 py-1.5 text-fg-muted hover:text-fg text-label-md rounded-md transition-colors"
      >
        Cancel
      </button>
    </span>
  );
}
