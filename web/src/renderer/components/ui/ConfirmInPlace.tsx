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
  focusOnMount?: boolean;
  onCancel?: () => void;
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
  focusOnMount = false,
  onCancel,
  onConfirm,
}: ConfirmInPlaceProps) {
  const [asking, setAsking] = useState(initiallyAsking);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const groupRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const interacted = useRef(initiallyAsking && focusOnMount);

  useLayoutEffect(() => {
    if (busy || !interacted.current) return;
    if (error) {
      confirmRef.current?.focus();
    } else {
      (asking ? cancelRef : triggerRef).current?.focus();
    }
  }, [asking, busy, error]);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
      setError(false);
      setAsking(false);
    } catch {
      setError(true);
    } finally {
      const active = document.activeElement;
      interacted.current = active === document.body || Boolean(groupRef.current?.contains(active));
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
    onCancel?.();
    interacted.current = true;
    setError(false);
    setAsking(false);
  }

  return (
    <span
      ref={groupRef}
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
