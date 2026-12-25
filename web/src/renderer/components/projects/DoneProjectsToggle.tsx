import { ChevronDown, ChevronRight } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';

interface DoneProjectsToggleProps {
  count: number;
  isOpen: boolean;
  onToggle: () => void;
  className?: string;
}

/** The row that stands in for a list's done projects and opens them in place. */
export function DoneProjectsToggle({
  count,
  isOpen,
  onToggle,
  className = '',
}: DoneProjectsToggleProps) {
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <button
      onClick={onToggle}
      aria-expanded={isOpen}
      data-testid="done-projects-toggle"
      className={`flex items-center gap-1 text-label-sm text-fg-faint hover:text-fg-muted transition-colors ${className}`}
    >
      <Chevron className={iconSize.xs} />
      {count} done
    </button>
  );
}
