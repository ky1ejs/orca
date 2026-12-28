import { useState, useRef, useEffect } from 'react';
import { Bell } from 'lucide-react';
import { IconButton } from '../ui/IconButton.js';
import { usePendingInvitations } from '../../hooks/useGraphQL.js';
import { InvitationList } from './InvitationList.js';

export function NotificationBell() {
  const { data } = usePendingInvitations();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const invitations = data?.pendingInvitations ?? [];
  const count = invitations.length;

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  return (
    <div
      className="relative"
      ref={dropdownRef}
      onKeyDown={(event) => {
        if (!isOpen || event.key !== 'Escape') return;
        event.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <IconButton
        ref={triggerRef}
        onClick={() => setIsOpen(!isOpen)}
        icon={<Bell />}
        label="Notifications"
        aria-expanded={isOpen}
        aria-description={count ? `${count} pending invitations` : undefined}
        data-testid="notification-bell"
      />
      {count > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 rounded-full bg-error px-1 text-label-xs font-bold text-fg"
        >
          {count}
        </span>
      )}

      {isOpen && (
        <div className="absolute top-full mt-2 bg-surface-overlay border border-edge-subtle rounded-md shadow-lg z-10 w-72 left-0 max-md:fixed max-md:inset-x-2 max-md:top-[calc(3.5rem+env(safe-area-inset-top))] max-md:w-auto animate-slide-up">
          <div className="px-3 py-2 border-b border-edge-subtle text-label-sm font-medium text-fg-muted uppercase tracking-wide">
            Invitations
          </div>
          <InvitationList invitations={invitations} />
        </div>
      )}
    </div>
  );
}
