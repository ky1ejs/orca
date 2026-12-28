import { useEffect, useRef, useCallback, useState, type ReactNode } from 'react';
import {
  House,
  Box,
  PanelLeft,
  SquareTerminal,
  Settings,
  LogOut,
  Target,
  User,
  GitFork,
  Scale,
  Search,
  Inbox,
  X,
} from 'lucide-react';
import { IconButton } from '../ui/IconButton.js';
import { useNavigation } from '../../navigation/context.js';
import type { NavigationState } from '../../navigation/routes.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { useMyTasks } from '../../hooks/useMyTasks.js';
import { useHomeNeedCount } from '../../hooks/useGraphQL.js';
import { NotificationBell } from '../notifications/NotificationBell.js';
import { ActiveTerminals } from './ActiveTerminals.js';
import { useActiveTerminals, type ActiveTerminalEntry } from '../../hooks/useActiveTerminals.js';
import { useSessionActivity } from '../../hooks/useSessionActivity.js';
import { isNeedsAttentionStatus, type SessionStatus } from '../../../shared/session-status.js';
import { useDaemonStatus } from '../../hooks/useDaemonStatus.js';
import { useBackendStatus } from '../../hooks/useBackendStatus.js';
import { StatusLights, StatusLightsCollapsed } from './StatusLights.js';
import { usePlatform } from '../../platform/usePlatform.js';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onLogout: () => void;
  onSearch: () => void;
  /** Shown as a drawer on a narrow screen, where the toggle closes it. */
  inDrawer?: boolean;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  onLogout,
  onSearch,
  inDrawer,
}: SidebarProps) {
  const { currentWorkspace } = useWorkspace();
  const { workspace, projects: allProjects, initiatives, inboxTasks } = useWorkspaceData();
  const { navigate, current } = useNavigation();
  const { count: myTaskCount } = useMyTasks();
  const [inboxOpen, setInboxOpen] = useState(false);
  const focusTerminals = useRef(false);
  const terminalsRef = useRef<HTMLDivElement>(null);
  const homeCount = useHomeNeedCount();

  // Preserve last-known projects/inbox so active terminals don't disappear
  // while workspace data is being refetched after cache invalidation.
  // Only use fallback when refetching the same workspace (not on workspace switch).
  const prevProjectsRef = useRef(allProjects);
  const prevInboxTasksRef = useRef(inboxTasks);
  const prevSlugRef = useRef(currentWorkspace?.slug);
  const hasWorkspaceData = !!workspace;
  const sameWorkspace = currentWorkspace?.slug === prevSlugRef.current;
  if (hasWorkspaceData) {
    prevProjectsRef.current = allProjects;
    prevInboxTasksRef.current = inboxTasks;
    prevSlugRef.current = currentWorkspace?.slug;
  }
  const useFallback = !hasWorkspaceData && sameWorkspace;
  const { entries: activeTerminals, refreshSessions } = useActiveTerminals(
    useFallback ? prevProjectsRef.current : allProjects,
    useFallback ? prevInboxTasksRef.current : inboxTasks,
  );
  const activeSessionIds = useSessionActivity();
  const { connected: daemonConnected, status: daemonStatus } = useDaemonStatus();
  const { connected: backendConnected } = useBackendStatus();
  const mcpConnected = daemonConnected && daemonStatus?.mcpServerPort != null;

  const platform = usePlatform();
  const isDesktop = platform.kind === 'electron';
  const handleCloseActiveTerminal = useCallback(
    async (entry: ActiveTerminalEntry) => {
      if (platform.kind !== 'electron') return;
      for (const sessionId of entry.sessionIds) {
        await platform.orca.agent.stop(sessionId);
        await platform.orca.db.deleteSession(sessionId);
      }
      refreshSessions();
    },
    [platform, refreshSessions],
  );

  useEffect(() => {
    if (collapsed || !focusTerminals.current) return;
    focusTerminals.current = false;
    terminalsRef.current?.querySelector('button')?.focus();
  }, [collapsed]);

  function navRow(
    label: string,
    icon: ReactNode,
    view: NavigationState['view'],
    {
      active = current.view === view,
      count,
      testId,
    }: {
      active?: boolean;
      count?: number;
      testId?: string;
    } = {},
  ) {
    return (
      <SidebarRow
        collapsed={collapsed}
        label={label}
        icon={icon}
        count={count}
        active={active}
        onClick={() => navigate({ view })}
        testId={testId}
      />
    );
  }

  const status = {
    daemon: isDesktop ? daemonConnected : undefined,
    mcpServer: isDesktop ? mcpConnected : undefined,
    backend: backendConnected,
  };
  const attention = activeTerminals.some(({ status }) =>
    isNeedsAttentionStatus(status as SessionStatus),
  );
  const collapseLabel = collapsed ? 'Expand sidebar' : inDrawer ? 'Close menu' : 'Collapse sidebar';

  return (
    <aside
      className={`flex min-h-0 flex-col border-r border-edge bg-surface-raised ${
        collapsed ? 'w-12 items-center' : inDrawer ? 'w-72' : 'w-[216px]'
      }`}
      data-testid={collapsed ? 'sidebar-collapsed' : 'sidebar'}
    >
      <div className={`flex items-center gap-1 ${collapsed ? 'flex-col py-2' : 'px-3 py-3'}`}>
        {!collapsed && (
          <button
            onClick={() => navigate({ view: 'initiatives' })}
            className="focus-ring mr-auto rounded-md px-1 text-heading-sm font-semibold"
          >
            Orca
          </button>
        )}
        <NotificationBell />
        <IconButton
          label={collapseLabel}
          icon={inDrawer ? <X /> : <PanelLeft />}
          onClick={onToggleCollapse}
          data-testid={collapsed ? 'sidebar-expand-btn' : 'sidebar-collapse-btn'}
        />
      </div>
      <nav
        aria-label="Main navigation"
        className={`flex min-h-0 w-full flex-1 flex-col gap-0.5 overflow-y-auto px-1 pb-2 ${collapsed ? 'items-center' : 'px-3'}`}
      >
        {navRow('Home', <House />, 'home', { count: homeCount })}
        {navRow('Projects', <Box />, 'projects', {
          active: current.view === 'projects' || current.view === 'project',
        })}
        <SidebarRow collapsed={collapsed} label="Search" icon={<Search />} onClick={onSearch} />
        <div className="my-2 w-full border-t border-edge-subtle" />
        {navRow('My Tasks', <User />, 'my-tasks', {
          count: myTaskCount || undefined,
          testId: 'sidebar-my-tasks-btn',
        })}
        {navRow('Decisions', <Scale />, 'decisions', {
          active: current.view === 'decisions' || current.view === 'decision',
          testId: 'sidebar-decisions-btn',
        })}
        {isDesktop &&
          navRow('Worktrees', <GitFork />, 'worktrees', {
            testId: 'sidebar-worktrees-btn',
          })}
        {inboxTasks.length > 0 && (
          <>
            <SidebarRow
              collapsed={collapsed}
              label="Inbox"
              icon={<Inbox />}
              count={inboxTasks.length}
              expanded={inboxOpen && !collapsed}
              onClick={() => {
                if (collapsed) onToggleCollapse();
                setInboxOpen(collapsed || !inboxOpen);
              }}
              testId="sidebar-inbox-btn"
            />
            {!collapsed &&
              inboxOpen &&
              inboxTasks.map((task) => (
                <SidebarRow
                  key={task.id}
                  label={`${task.displayId} ${task.title}`}
                  active={current.view === 'task' && current.id === task.id}
                  onClick={() => navigate({ view: 'task', id: task.id, taskName: task.title })}
                />
              ))}
          </>
        )}
        <section
          aria-label="Initiatives"
          className={`mt-2 w-full border-t border-edge-subtle pt-2 ${collapsed ? 'grid justify-items-center' : ''}`}
        >
          {navRow('Initiatives', <Target />, 'initiatives', {
            active: current.view === 'initiatives' || (collapsed && current.view === 'initiative'),
          })}
          {!collapsed &&
            initiatives.map((initiative) => (
              <SidebarRow
                key={initiative.id}
                label={initiative.name}
                active={current.view === 'initiative' && current.id === initiative.id}
                onClick={() =>
                  navigate({
                    view: 'initiative',
                    id: initiative.id,
                    initiativeName: initiative.name,
                  })
                }
              />
            ))}
        </section>
        {collapsed && activeTerminals.length > 0 && (
          <SidebarRow
            collapsed
            label="Active Terminals"
            icon={<SquareTerminal />}
            count={activeTerminals.length}
            attention={attention}
            testId="active-terminals-collapsed"
            onClick={() => {
              focusTerminals.current = true;
              onToggleCollapse();
            }}
          />
        )}
        {!collapsed && (
          <div ref={terminalsRef}>
            <ActiveTerminals
              entries={activeTerminals}
              activeSessionIds={activeSessionIds}
              onClose={handleCloseActiveTerminal}
            />
          </div>
        )}
      </nav>
      <div
        className={`grid w-full gap-0.5 border-t border-edge p-1 ${collapsed ? 'justify-items-center' : 'px-3'}`}
      >
        {navRow('Settings', <Settings />, 'settings')}
        <SidebarRow collapsed={collapsed} label="Sign out" icon={<LogOut />} onClick={onLogout} />
      </div>
      <div className="w-full border-t border-edge">
        {collapsed ? (
          <StatusLightsCollapsed {...status} />
        ) : (
          <>
            <StatusLights {...status} />
            <div className="px-3 pb-2 text-label-xs text-fg-faint">
              v{__APP_VERSION__} ({__GIT_HASH__})
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

function SidebarRow({
  collapsed,
  label,
  icon,
  active,
  count,
  expanded,
  onClick,
  attention,
  testId,
}: {
  collapsed?: boolean;
  label: string;
  icon?: ReactNode;
  active?: boolean;
  count?: number;
  expanded?: boolean;
  onClick: () => void;
  attention?: boolean;
  testId?: string;
}) {
  const badge = count !== undefined && (
    <span
      className={`shrink-0 tabular-nums ${collapsed ? 'absolute -right-0.5 -top-1 rounded bg-surface-raised px-0.5 text-label-xs' : 'text-label-sm'} ${attention ? 'text-warning' : 'text-permission'}`}
      aria-hidden="true"
    >
      {collapsed && count > 99 ? '99+' : count}
    </span>
  );
  const props = {
    'aria-current': active ? ('page' as const) : undefined,
    'aria-expanded': expanded,
    'data-testid': testId,
    'aria-description':
      count === undefined
        ? undefined
        : label === 'Home'
          ? `${count} need you across all workspaces`
          : `${count} items`,
    onClick,
  };
  if (collapsed) {
    return (
      <div className="relative">
        <IconButton
          {...props}
          label={label}
          icon={icon}
          className="aria-[current=page]:bg-surface-inset"
        />
        {badge}
      </div>
    );
  }
  return (
    <button
      {...props}
      type="button"
      title={label}
      className="focus-ring flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-body-sm text-fg-secondary hover:bg-surface-hover aria-[current=page]:bg-surface-inset aria-[current=page]:text-fg touch:min-h-11"
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
    </button>
  );
}
