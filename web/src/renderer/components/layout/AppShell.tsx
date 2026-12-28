import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  memo,
  lazy,
  Suspense,
  type ReactNode,
} from 'react';
import { Download } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { isActiveSessionStatus, SessionStatus } from '../../../shared/session-status.js';
import { Sidebar } from './Sidebar.js';
import { LoadBoundary } from '../shared/LoadBoundary.js';
import { useNavigation } from '../../navigation/context.js';
import { HomeView, type HomeReceipt } from '../home/HomeView.js';
import { InitiativeList } from '../initiatives/InitiativeList.js';
import { InitiativeDetail } from '../initiatives/InitiativeDetail.js';
import { ProjectList } from '../projects/ProjectList.js';
import { ProjectDetail } from '../projects/ProjectDetail.js';
import { TaskDetail } from '../tasks/TaskDetail.js';
import { TaskAddressLookup } from '../tasks/TaskAddressLookup.js';
import { MyTasksView } from '../tasks/MyTasksView.js';
import { DecisionsView } from '../decisions/DecisionsView.js';
import { WorkspaceSettings } from '../settings/WorkspaceSettings.js';
import { WorktreeListView } from '../worktrees/WorktreeListView.js';
import { useWorkspace } from '../../workspace/context.js';
import { useWorkspaceData } from '../../workspace/workspace-data-context.js';
import { useTerminalSessions, type TerminalSessionInfo } from '../../hooks/useTerminalSessions.js';
import { useBootstrapStatus } from '../../hooks/useBootstrapStatus.js';
import { useMe } from '../../hooks/useGraphQL.js';
import { TerminalTabs } from '../terminal/TerminalTabs.js';
import { TerminalPRStatusBar } from '../terminal/TerminalPRStatusBar.js';
import { TerminalSetupView } from '../terminal/TerminalSetupView.js';
import { OnboardingFlow } from '../onboarding/OnboardingFlow.js';
import { useOnboarding } from '../onboarding/use-onboarding.js';
import { KeyboardShortcutHelp } from './KeyboardShortcutHelp.js';
import { EmptyTerminalArea } from './EmptyState.js';
import { PageHeader, type PhoneHeaderActions } from './PageHeader.js';
import { TaskHeaderProvider, useTaskLaunching } from '../tasks/TaskHeaderContext.js';
import { useKeyboardShortcuts, type ShortcutDefinition } from '../../hooks/useKeyboardShortcuts.js';
import { QuickCreateTask } from '../tasks/QuickCreateTask.js';
import { CommandPalette } from '../command-palette/CommandPalette.js';
import { usePreferences } from '../../preferences/context.js';
import { useResizablePanel } from '../../hooks/useResizablePanel.js';
import { usePlatform } from '../../platform/usePlatform.js';
import { useNarrowScreen } from '../../hooks/useNarrowScreen.js';

// Terminals exist only in the desktop app. Loading xterm.js on demand keeps
// it out of the web app's bundle.
const AgentTerminal = lazy(() =>
  import('../terminal/AgentTerminal.js').then((m) => ({ default: m.AgentTerminal })),
);

interface AppShellProps {
  onLogout: () => void;
}

interface MainContentProps {
  sessions: TerminalSessionInfo[];
  refreshSessions: () => void;
  home: ReactNode;
}

function MainContent({ sessions, refreshSessions, home }: MainContentProps) {
  const { current } = useNavigation();

  switch (current.view) {
    case 'home':
      return home;
    case 'initiatives':
      return <InitiativeList />;
    case 'initiative':
      return current.id ? <InitiativeDetail initiativeId={current.id} /> : <InitiativeList />;
    case 'projects':
      return <ProjectList />;
    case 'my-tasks':
      return <MyTasksView />;
    case 'decisions':
    case 'decision':
      return <DecisionsView decisionRef={current.displayId ?? current.id} />;
    case 'worktrees':
      return <WorktreeListView />;
    case 'project':
      return current.id ? <ProjectDetail projectId={current.id} /> : <InitiativeList />;
    case 'task':
      if (current.id) {
        return (
          <TaskDetail taskId={current.id} sessions={sessions} refreshSessions={refreshSessions} />
        );
      }
      return current.displayId ? (
        <TaskAddressLookup displayId={current.displayId} />
      ) : (
        <InitiativeList />
      );
    case 'settings':
      return <WorkspaceSettings />;
    default:
      return <InitiativeList />;
  }
}

/**
 * Renders ALL session terminals stacked via absolute positioning.
 * Only the active terminal is visible; others use visibility: hidden.
 * Terminals stay mounted across tab switches so xterm.js buffers persist
 * and no replay/remount cycle is needed — matching VS Code's approach.
 */
const TerminalPanel = memo(function TerminalPanel({
  sessions,
  activeSessionId,
}: {
  sessions: TerminalSessionInfo[];
  activeSessionId: string | null;
}) {
  return (
    <div className="flex-1 overflow-hidden relative">
      <LoadBoundary
        message="The terminal couldn't load. Restart Orca to try again."
        testId="terminal-load-error"
      >
        <Suspense fallback={null}>
          {sessions.map((session) => (
            <AgentTerminal
              key={session.id}
              sessionId={session.id}
              visible={session.id === activeSessionId}
              status={session.status}
            />
          ))}
        </Suspense>
      </LoadBoundary>
    </div>
  );
});

// Must render inside TaskHeaderProvider so useTaskLaunching can read the lifted launching state.
function TerminalAreaBody({
  sessions,
  activeSessionId,
  setActiveSessionId,
  handleCloseSession,
}: {
  sessions: TerminalSessionInfo[];
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;
  handleCloseSession: (sessionId: string) => Promise<void>;
}) {
  const { launching } = useTaskLaunching();
  const activeSession = sessions.find((s) => s.id === activeSessionId);
  const bootstrapStatus = useBootstrapStatus(activeSession?.working_directory ?? null);

  const sessionBootstrapping = activeSession?.status === SessionStatus.Bootstrapping;
  const showSetupView = launching || sessionBootstrapping || bootstrapStatus.state === 'failed';

  if (sessions.length === 0) {
    if (launching) {
      return <TerminalSetupView status={bootstrapStatus} launching={launching} />;
    }
    return <EmptyTerminalArea />;
  }

  // Keep TerminalPanel mounted whenever sessions exist so xterm.js buffers and
  // ResizeObservers survive tab switches into and out of bootstrapping sessions.
  // The setup view overlays the panel rather than replacing it.
  return (
    <>
      <TerminalTabs
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={setActiveSessionId}
        onCloseSession={handleCloseSession}
      />
      <div className="relative flex flex-col flex-1 overflow-hidden">
        <TerminalPanel sessions={sessions} activeSessionId={activeSessionId} />
        {showSetupView && (
          <div className="absolute inset-0 z-10 bg-surface flex flex-col">
            <TerminalSetupView status={bootstrapStatus} launching={launching} />
          </div>
        )}
      </div>
    </>
  );
}

export function AppShell({ onLogout }: AppShellProps) {
  const platform = usePlatform();
  const { current, navigate, goBack, goForward } = useNavigation();
  const { loading: workspaceLoading, workspaces } = useWorkspace();
  const { projects, fetching: projectsFetching } = useWorkspaceData();
  const { data: meData } = useMe();
  const taskId = current.view === 'task' ? current.id : undefined;
  const showTerminal = !!taskId && platform.kind === 'electron';
  const { sessions, refresh } = useTerminalSessions(taskId);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // On a narrow screen the sidebar is a drawer, closed until the menu opens it.
  const narrowScreen = useNarrowScreen();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { terminalPanelHeight, setTerminalPanelHeight } = usePreferences();
  const { handleProps: resizeHandleProps, isDragging: isResizingTerminal } = useResizablePanel({
    height: terminalPanelHeight,
    onHeightChange: setTerminalPanelHeight,
    minHeight: 120,
    maxHeightFraction: 0.8,
  });
  const terminalDockRef = useRef<HTMLDivElement>(null);

  // The terminal sits over the bottom of the scrolling page. Its height (and
  // its h-1.5 handle) is what a sticky panel, or a focused field the page
  // scrolls to, leaves room for (index.css).
  useEffect(() => {
    if (!showTerminal) return;
    const root = document.documentElement.style;
    root.setProperty('--page-footer-height', `calc(${terminalPanelHeight}px + 0.375rem)`);
    return () => root.removeProperty('--page-footer-height');
  }, [showTerminal, terminalPanelHeight]);

  // A wheel over the terminal scrolls its history, never the page under it.
  // xterm stops the event only while its own position changes, so at the top
  // or bottom of its history the page would move instead.
  useEffect(() => {
    const dock = terminalDockRef.current;
    if (!dock) return;
    const keepInTerminal = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('.xterm')) {
        event.preventDefault();
      }
    };
    dock.addEventListener('wheel', keepInTerminal, { passive: false });
    return () => dock.removeEventListener('wheel', keepInTerminal);
  }, [showTerminal]);

  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [homeReceipts, setHomeReceipts] = useState<HomeReceipt[]>([]);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);

  // Ref for sessions used in shortcut actions — avoids recreating shortcuts on every session change
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  // Auto-select session when none is selected or current selection is invalid
  useEffect(() => {
    if (activeSessionId && sessions.some((s) => s.id === activeSessionId)) {
      return; // Current selection is valid, don't override manual tab choice
    }
    if (sessions.length > 0) {
      const active = sessions.find((s) => isActiveSessionStatus(s.status));
      setActiveSessionId(active?.id ?? sessions[0].id);
    } else {
      setActiveSessionId(null);
    }
  }, [sessions, activeSessionId]);

  const phoneHeaderActions = useMemo<PhoneHeaderActions>(
    () => ({
      onOpenMenu: () => setDrawerOpen(true),
      onSearch: () => setShowCommandPalette(true),
      onNewTask: () => setShowQuickCreate(true),
    }),
    [],
  );

  // Picking a page in the drawer closes it.
  useEffect(() => {
    setDrawerOpen(false);
  }, [current]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  // Listen for auto-update readiness
  useEffect(() => {
    if (platform.kind !== 'electron') return;
    return platform.orca.updates.onUpdateReady((version) => {
      setUpdateVersion(version);
    });
  }, [platform]);

  // Listen for auto-update errors
  useEffect(() => {
    if (platform.kind !== 'electron') return;
    return platform.orca.updates.onUpdateError((message) => {
      console.error('[updater] Error:', message);
    });
  }, [platform]);

  const handleCloseSession = useCallback(
    async (sessionId: string) => {
      if (platform.kind !== 'electron') return;
      await platform.orca.pty.kill(sessionId);
      await platform.orca.db.deleteSession(sessionId);
      refresh();
    },
    [platform, refresh],
  );

  const { showOnboarding, completeOnboarding } = useOnboarding({
    userId: meData?.me?.id,
    loading: workspaceLoading || projectsFetching,
    workspaceCount: workspaces.length,
    projectCount: projects.length,
  });

  // Keyboard shortcut definitions — use refs for values that change frequently
  // so the shortcuts array doesn't need to be recreated
  const shortcuts: ShortcutDefinition[] = useMemo(
    () => [
      {
        key: 'n',
        metaKey: true,
        shiftKey: true,
        label: 'New Project',
        description: 'Create a new project',
        action: () => {
          navigate({ view: 'projects' });
        },
      },
      {
        key: 'n',
        metaKey: true,
        label: 'New Task',
        description: 'New task in current project',
        action: () => {
          if (current.view === 'project' && current.id) {
            // Already on project view, the ProjectDetail will handle it
            navigate({ view: 'project', id: current.id, projectName: current.projectName });
          }
        },
      },
      {
        key: 't',
        metaKey: true,
        label: 'New Terminal',
        description: 'New standalone terminal',
        action: () => {
          // Standalone terminal — not implemented yet
        },
      },
      {
        key: 'Enter',
        metaKey: true,
        label: 'Open Terminal',
        description: 'Open or restart terminal for current task',
        action: () => {
          if (current.view === 'task' && current.id) {
            const agentButton = document.querySelector<HTMLButtonElement>(
              '[data-testid="agent-button"]',
            );
            if (agentButton && !agentButton.disabled) {
              agentButton.click();
            }
          }
        },
      },
      {
        key: 'w',
        metaKey: true,
        label: 'Close Tab',
        description: 'Close current terminal tab',
        action: () => {
          if (activeSessionId) {
            handleCloseSession(activeSessionId);
          }
        },
      },
      ...Array.from({ length: 9 }, (_, i) => ({
        key: String(i + 1),
        metaKey: true,
        label: `Tab ${i + 1}`,
        description: `Switch to terminal tab ${i + 1}`,
        action: () => {
          const currentSessions = sessionsRef.current;
          if (currentSessions.length > i) {
            setActiveSessionId(currentSessions[i].id);
          }
        },
      })),
      {
        key: 'c',
        label: 'Quick Create Task',
        description: 'Create a task from anywhere',
        action: () => {
          setShowQuickCreate(true);
        },
      },
      {
        key: 'k',
        metaKey: true,
        label: 'Command Palette',
        description: 'Open command palette',
        action: () => {
          setShowCommandPalette(true);
        },
      },
      {
        key: ',',
        metaKey: true,
        label: 'Settings',
        description: 'Open settings',
        action: () => {
          navigate({ view: 'settings' });
        },
      },
      {
        key: '[',
        metaKey: true,
        label: 'Back',
        description: 'Go back',
        action: () => {
          goBack();
        },
      },
      {
        key: ']',
        metaKey: true,
        label: 'Forward',
        description: 'Go forward',
        action: () => {
          goForward();
        },
      },
      {
        key: 'p',
        metaKey: true,
        label: 'Command Palette',
        description: 'Open command palette',
        action: () => {
          setShowCommandPalette(true);
        },
      },
      {
        key: '/',
        metaKey: true,
        label: 'Help',
        description: 'Show keyboard shortcuts',
        action: () => {
          setShowShortcutHelp((prev) => !prev);
        },
      },
      {
        key: '?',
        label: 'Help',
        description: 'Show keyboard shortcuts',
        action: () => {
          setShowShortcutHelp((prev) => !prev);
        },
      },
    ],
    [current, navigate, activeSessionId, handleCloseSession, goBack, goForward],
  );

  useKeyboardShortcuts({ shortcuts });

  // Filter shortcuts for the help modal (exclude duplicate "?", tab 2-9, and Cmd+P alias)
  const displayShortcuts = shortcuts.filter(
    (s) =>
      s.key !== '?' &&
      !(s.metaKey && ['2', '3', '4', '5', '6', '7', '8', '9'].includes(s.key)) &&
      !(s.key === 'p' && s.metaKey),
  );

  if (showOnboarding) {
    return (
      <div className="flex min-h-dvh bg-surface text-fg">
        <OnboardingFlow onComplete={completeOnboarding} />
        <KeyboardShortcutHelp
          shortcuts={displayShortcuts}
          isOpen={showShortcutHelp}
          onClose={() => setShowShortcutHelp(false)}
        />
        <CommandPalette
          isOpen={showCommandPalette}
          onClose={() => setShowCommandPalette(false)}
          onShowQuickCreate={() => setShowQuickCreate(true)}
          onShowShortcutHelp={() => setShowShortcutHelp(true)}
        />
      </div>
    );
  }

  return (
    // The page itself scrolls, not a box inside it, so a phone's browser bars
    // collapse as it scrolls and no inner scroller can catch a swipe. The
    // header, the desktop sidebar and the desktop app's terminal stay put by
    // being sticky.
    <div className="flex min-h-dvh bg-surface text-fg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {narrowScreen && drawerOpen && (
        <div
          className="fixed inset-0 bg-surface-overlay z-modal-backdrop animate-fade-in"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
          data-testid="sidebar-drawer-backdrop"
        />
      )}
      {/* One Sidebar for both layouts, so its expanded sections survive the
          drawer closing and the window crossing the breakpoint. */}
      <div
        className={
          narrowScreen
            ? `fixed inset-y-0 left-0 z-modal flex max-w-[85vw] bg-surface-raised pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] transition-transform ${drawerOpen ? '' : '-translate-x-full invisible'}`
            : 'sticky top-0 h-dvh flex shrink-0'
        }
        data-testid={narrowScreen ? 'sidebar-drawer' : undefined}
      >
        <Sidebar
          collapsed={!narrowScreen && sidebarCollapsed}
          onToggleCollapse={
            narrowScreen ? () => setDrawerOpen(false) : () => setSidebarCollapsed((prev) => !prev)
          }
          onLogout={onLogout}
          inDrawer={narrowScreen}
        />
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        {updateVersion && platform.kind === 'electron' && (
          <div className="bg-surface-overlay border-b border-edge-subtle text-fg px-4 py-2 text-body-sm flex items-center justify-between shrink-0">
            <span>Orca v{updateVersion} is ready to install.</span>
            <button
              onClick={() => platform.orca.updates.install()}
              className="bg-accent hover:bg-accent-hover text-on-accent px-3 py-1 rounded text-label-sm font-medium transition-colors"
            >
              <Download className={`${iconSize.sm} mr-1 inline-block`} />
              Restart &amp; Update
            </button>
          </div>
        )}
        <TaskHeaderProvider>
          <PageHeader phone={narrowScreen ? phoneHeaderActions : undefined} />
          {/* Clipped sideways, not scrolled, so it can't widen the page and
              stays out of the way of sticky content inside it. */}
          <main className="flex-1 overflow-x-clip pb-[env(safe-area-inset-bottom)]">
            <MainContent
              sessions={sessions}
              refreshSessions={refresh}
              home={
                <HomeView
                  onNewTask={() => setShowQuickCreate(true)}
                  receipts={homeReceipts}
                  onAnswer={(receipt) => setHomeReceipts((items) => [...items, receipt])}
                  onUndo={(receipt) =>
                    setHomeReceipts((items) => items.filter((item) => item !== receipt))
                  }
                />
              }
            />
          </main>
          {showTerminal && (
            <div
              ref={terminalDockRef}
              className="sticky bottom-0 z-sticky flex flex-col bg-surface"
            >
              <div
                {...resizeHandleProps}
                className={`h-1.5 shrink-0 cursor-row-resize border-t border-edge hover:bg-accent-muted active:bg-accent-muted${isResizingTerminal ? ' bg-accent-muted' : ''}`}
              />
              <div
                className="shrink-0 flex flex-col overflow-hidden"
                style={{ height: terminalPanelHeight }}
              >
                <TerminalPRStatusBar taskId={taskId} />
                <TerminalAreaBody
                  sessions={sessions}
                  activeSessionId={activeSessionId}
                  setActiveSessionId={setActiveSessionId}
                  handleCloseSession={handleCloseSession}
                />
              </div>
            </div>
          )}
        </TaskHeaderProvider>
      </div>
      <KeyboardShortcutHelp
        shortcuts={displayShortcuts}
        isOpen={showShortcutHelp}
        onClose={() => setShowShortcutHelp(false)}
      />
      <QuickCreateTask
        isOpen={showQuickCreate}
        onClose={() => setShowQuickCreate(false)}
        projects={projects}
      />
      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        onShowQuickCreate={() => setShowQuickCreate(true)}
        onShowShortcutHelp={() => setShowShortcutHelp(true)}
      />
    </div>
  );
}
