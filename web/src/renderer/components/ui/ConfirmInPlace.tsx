import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button.js';

interface ConfirmInPlaceProps {
  children: ReactNode;
  icon?: ReactNode;
  question: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busyLabel?: string;
  initiallyAsking?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmInPlace({
  children,
  icon,
  question,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  busyLabel = 'Deleting…',
  initiallyAsking = false,
  onConfirm,
}: ConfirmInPlaceProps) {
  const [asking, setAsking] = useState(initiallyAsking);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const interacted = useRef(false);

  useLayoutEffect(() => {
    if (busy) return;
    if (error) {
      confirmRef.current?.focus();
    } else if (interacted.current) {
      (asking ? cancelRef : triggerRef).current?.focus();
    }
  }, [asking, busy, error]);

  async function confirm() {
    interacted.current = true;
    setBusy(true);
    try {
      await onConfirm();
      setError(false);
      setAsking(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (!asking) {
    return (
      <Button
        ref={triggerRef}
        variant="danger"
        size="sm"
        icon={icon}
        onClick={() => {
          interacted.current = true;
          setAsking(true);
        }}
      >
        {children}
      </Button>
    );
  }

  function cancel() {
    interacted.current = true;
    setError(false);
    setAsking(false);
  }

  return (
    <span
      role="group"
      aria-label={question}
      className="inline-flex flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      <span className="text-body text-fg-secondary">{question}</span>
      <Button
        ref={confirmRef}
        variant="danger"
        size="sm"
        busy={busy}
        busyLabel={busyLabel}
        onClick={confirm}
      >
        {confirmLabel}
      </Button>
      <Button ref={cancelRef} variant="quiet" size="sm" disabled={busy} onClick={cancel}>
        {cancelLabel}
      </Button>
      {error && (
        <span role="alert" className="basis-full text-label-sm text-error">
          Could not complete this action. Try again.
        </span>
      )}
    </span>
  );
}
