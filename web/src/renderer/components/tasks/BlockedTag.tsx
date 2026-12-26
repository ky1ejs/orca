import { Ban } from 'lucide-react';

interface BlockedTagProps {
  /** An icon alone, for a row too narrow for the word. */
  iconOnly?: boolean;
  className?: string;
}

/**
 * Marks a task that an unfinished task or an open decision blocks
 * (`Task.isBlocked`). It goes wherever a task is shown by its title, and takes
 * its text size from where it sits.
 */
export function BlockedTag({ iconOnly, className = '' }: BlockedTagProps) {
  if (iconOnly) {
    return (
      <span
        className={`flex-shrink-0 text-warning ${className}`}
        role="img"
        aria-label="Blocked"
        title="Blocked"
      >
        <Ban className="w-3 h-3" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className={`flex-shrink-0 whitespace-nowrap font-medium text-warning ${className}`}>
      Blocked
    </span>
  );
}
