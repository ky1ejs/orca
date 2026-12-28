import { Ellipsis, Menu as MenuIcon, Plus, Search } from 'lucide-react';
import { useNavigation } from '../../navigation/context.js';
import { NotificationBell } from '../notifications/NotificationBell.js';
import { IconButton } from '../ui/IconButton.js';
import { Menu } from '../ui/Menu.js';
import { Breadcrumbs } from './Breadcrumbs.js';
import { HeaderTerminalControls } from '../tasks/HeaderTerminalControls.js';
import { useTaskHeaderControls } from '../tasks/TaskHeaderContext.js';
import { iconSize } from '../../tokens/icon-size.js';

/** Header buttons for a phone, and narrow desktop windows. */
export interface PhoneHeaderActions {
  /** Opens the sidebar, which is a drawer on a narrow screen. */
  onOpenMenu?: () => void;
  /** Opens the command palette (Cmd+K on a keyboard). */
  onSearch?: () => void;
  /** Opens quick create ('c' on a keyboard). */
  onNewTask: () => void;
  onLogout?: () => void;
}

interface PageHeaderProps {
  /** Set on narrow screens. The breadcrumb then shortens to the current page. */
  phone?: PhoneHeaderActions;
}

const PHONE_BUTTON =
  'size-11 shrink-0 flex items-center justify-center rounded text-fg-muted hover:text-fg transition-colors';

export function PageHeader({ phone }: PageHeaderProps) {
  const controls = useTaskHeaderControls();

  // Sticky over the scrolling page, at the height index.css gives it, so
  // anything else sticky can sit just below it.
  return (
    <div className="sticky top-0 z-sticky shrink-0 h-(--page-header-height) flex items-center justify-between border-b border-edge-subtle bg-surface pt-[env(safe-area-inset-top)]">
      <div className={`flex items-center gap-2 min-w-0 ${phone?.onLogout ? 'pl-3' : ''}`}>
        {phone?.onOpenMenu && (
          <button
            onClick={phone.onOpenMenu}
            className={`${PHONE_BUTTON} ml-1`}
            aria-label="Open menu"
            data-testid="open-menu-btn"
          >
            <MenuIcon className={iconSize.md} />
          </button>
        )}
        <Breadcrumbs compact={!!phone} />
        {controls && !phone && (
          <span className="text-fg-faint text-label-sm font-mono">{controls.displayId}</span>
        )}
      </div>
      <div className="flex items-center shrink-0">
        {/* Returns nothing on the web; a narrow desktop window still needs it. */}
        <HeaderTerminalControls />
        {phone && (
          <div className="flex items-center mr-1">
            {phone.onSearch && (
              <button onClick={phone.onSearch} className={PHONE_BUTTON} aria-label="Search">
                <Search className={iconSize.md} />
              </button>
            )}
            <button onClick={phone.onNewTask} className={PHONE_BUTTON} aria-label="New task">
              <Plus className={iconSize.md} />
            </button>
            {phone.onLogout && (
              <>
                <NotificationBell />
                <PhoneAccountMenu onLogout={phone.onLogout} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const phonePages = [
  { value: 'my-tasks', label: 'My Tasks' },
  { value: 'decisions', label: 'Decisions' },
  { value: 'initiatives', label: 'Initiatives' },
  { value: 'settings', label: 'Settings' },
] as const;

function PhoneAccountMenu({ onLogout }: { onLogout: () => void }) {
  const { navigate } = useNavigation();
  return (
    <Menu
      label="More options"
      items={[...phonePages, { value: 'logout', label: 'Sign out' }]}
      trigger={(props) => (
        <IconButton {...props} label="More options" icon={<Ellipsis />} className="size-11" />
      )}
      onSelect={(value) => {
        if (value === 'logout') onLogout();
        const page = phonePages.find((item) => item.value === value);
        if (page) navigate({ view: page.value });
      }}
    />
  );
}
