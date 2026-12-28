import { Folder, House, Search } from 'lucide-react';
import { useNavigation } from '../../navigation/context.js';
import { Button } from '../ui/Button.js';

const tabs = [
  { label: 'Home', view: 'home', icon: House },
  { label: 'Projects', view: 'projects', icon: Folder },
  { label: 'Search', icon: Search },
] as const;

export function PhoneTabs({ onSearch }: { onSearch: () => void }) {
  const { current, navigate } = useNavigation();

  return (
    <nav
      aria-label="Phone navigation"
      className="phone-tabs fixed inset-x-0 bottom-0 z-sticky grid grid-cols-3 border-t border-edge-subtle bg-surface-raised pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)]"
    >
      {tabs.map(({ label, icon: Icon, ...tab }) => {
        const view = 'view' in tab ? tab.view : undefined;
        const active = view === current.view || (view === 'projects' && current.view === 'project');
        return (
          <Button
            key={label}
            variant="quiet"
            aria-current={active ? 'page' : undefined}
            className={`h-16 rounded-none [&>span:first-child]:flex-col [&>span:first-child]:gap-1 ${active ? 'font-semibold text-fg' : 'text-fg-secondary'}`}
            onClick={view ? () => navigate({ view }) : onSearch}
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </Button>
        );
      })}
    </nav>
  );
}
