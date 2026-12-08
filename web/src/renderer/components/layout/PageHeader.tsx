import { Menu } from 'lucide-react';
import { Breadcrumbs } from './Breadcrumbs.js';
import { HeaderTerminalControls } from '../tasks/HeaderTerminalControls.js';
import { useTaskHeaderControls } from '../tasks/TaskHeaderContext.js';
import { iconSize } from '../../tokens/icon-size.js';

interface PageHeaderProps {
  /** Set on narrow screens, where the sidebar is a drawer this button opens. */
  onOpenMenu?: () => void;
}

export function PageHeader({ onOpenMenu }: PageHeaderProps) {
  const controls = useTaskHeaderControls();

  return (
    <div className="shrink-0 flex items-center justify-between border-b border-edge-subtle">
      <div className="flex items-center gap-2 min-w-0">
        {onOpenMenu && (
          <button
            onClick={onOpenMenu}
            className="ml-2 p-2 text-fg-muted hover:text-fg transition-colors shrink-0"
            aria-label="Open menu"
            data-testid="open-menu-btn"
          >
            <Menu className={iconSize.md} />
          </button>
        )}
        <Breadcrumbs />
        {controls && (
          <span className="text-fg-faint text-label-sm font-mono">{controls.displayId}</span>
        )}
      </div>
      <HeaderTerminalControls />
    </div>
  );
}
