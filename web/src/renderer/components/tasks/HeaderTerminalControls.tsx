import { useState, useEffect, useRef } from 'react';
import { createPerfTimer, rendererPerfLog } from '../../../shared/perf.js';
import { SquareTerminal, RotateCcw, ChevronDown, Sparkles, Check, Square } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { AgentStatus } from '../terminal/AgentStatus.js';
import { SessionStatus } from '../../../shared/session-status.js';
import {
  useTaskHeaderControls,
  useTaskLaunching,
  useTaskStartAction,
} from './TaskHeaderContext.js';
import { useSessionActivity } from '../../hooks/useSessionActivity.js';
import { usePreferences } from '../../preferences/context.js';
import { useBootstrapStatus } from '../../hooks/useBootstrapStatus.js';
import { BootstrapIndicator } from './BootstrapIndicator.js';
import { usePlatform } from '../../platform/usePlatform.js';
import { ExternalAgentStartDialog } from './ExternalAgentStartDialog.js';

function RegisterTaskStart({ taskId, invoke }: { taskId: string; invoke: () => void }) {
  const actionRef = useTaskStartAction();
  useEffect(() => {
    if (!actionRef) return;
    actionRef.current = { taskId, invoke };
    return () => {
      actionRef.current = null;
    };
  }, [actionRef, taskId, invoke]);
  return null;
}

export function HeaderTerminalControls() {
  const platform = usePlatform();
  const controls = useTaskHeaderControls();
  const { launching, setLaunching } = useTaskLaunching();
  const [launchMenuOpen, setLaunchMenuOpen] = useState(false);
  // An agent start waiting for confirmation, for an external task.
  const [pendingStart, setPendingStart] = useState<(() => void) | null>(null);
  const launchMenuRef = useRef<HTMLDivElement>(null);
  const { agentLaunchMode, setAgentLaunchMode } = usePreferences();
  const activeSessionIds = useSessionActivity();
  const [worktreePath, setWorktreePath] = useState<string | null>(null);
  // Use the active session's working directory as the worktree path if we don't have one yet
  const effectiveWorktreePath = worktreePath ?? controls?.activeSession?.working_directory ?? null;
  const bootstrapStatus = useBootstrapStatus(effectiveWorktreePath);

  useEffect(() => {
    if (!launchMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (launchMenuRef.current && !launchMenuRef.current.contains(e.target as Node)) {
        setLaunchMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [launchMenuOpen]);

  if (!controls) return null;
  if (platform.kind !== 'electron') return null;

  const {
    activeSession,
    errorSession,
    projectDirectory,
    refreshSessions,
    buildMetadata,
    onAgentError,
    taskId,
  } = controls;

  // Every way of starting an agent goes through here: on an external task a
  // person confirms first, and nothing starts one automatically.
  const startConfirmingIfExternal = (start: () => void) => {
    if (buildMetadata().isExternal) setPendingStart(() => start);
    else start();
  };

  const confirmDialog = pendingStart && (
    <ExternalAgentStartDialog
      onConfirm={() => {
        setPendingStart(null);
        pendingStart();
      }}
      onCancel={() => setPendingStart(null)}
    />
  );

  const handleLaunchAgent = (options?: { planMode?: boolean }) =>
    !pendingStart && startConfirmingIfExternal(() => void launchAgent(options));

  const handleRestartAgent = () => {
    if (!pendingStart) startConfirmingIfExternal(() => void restartAgent());
  };

  const launchAgent = async (options?: { planMode?: boolean }) => {
    if (!projectDirectory) {
      onAgentError({
        message: 'No project directory set.',
        suggestion: 'Set the project directory before launching an agent.',
      });
      return;
    }
    setLaunching(true);
    onAgentError(null);
    try {
      const mark = createPerfTimer('agent-launch', rendererPerfLog);
      const result = await platform.orca.agent.launch(
        taskId,
        projectDirectory,
        options,
        buildMetadata(),
      );
      mark('ipc-complete');
      if (result.success && result.worktreePath) {
        setWorktreePath(result.worktreePath);
      }
      if (!result.success && result.error) {
        onAgentError({ message: result.error.message, suggestion: result.error.suggestion });
      }
      refreshSessions();
    } finally {
      setLaunching(false);
    }
  };

  const handleStopAgent = async () => {
    if (!activeSession) return;
    await platform.orca.agent.stop(activeSession.id);
    refreshSessions();
  };

  const restartAgent = async () => {
    if (!errorSession) return;
    if (!projectDirectory) {
      onAgentError({
        message: 'No project directory set.',
        suggestion: 'Set the project directory before restarting an agent.',
      });
      return;
    }
    setLaunching(true);
    onAgentError(null);
    try {
      const result = await platform.orca.agent.restart(
        taskId,
        errorSession.id,
        projectDirectory,
        undefined,
        buildMetadata(),
      );
      if (!result.success && result.error) {
        onAgentError({ message: result.error.message, suggestion: result.error.suggestion });
      }
      refreshSessions();
    } finally {
      setLaunching(false);
    }
  };

  if (launching) {
    return (
      <div className="flex items-center px-6">
        <button
          disabled
          className="px-2.5 py-1 bg-surface-hover text-fg-muted text-label-sm rounded-md cursor-not-allowed"
          data-testid="agent-button"
        >
          {activeSession?.status === SessionStatus.Bootstrapping
            ? 'Bootstrapping...'
            : 'Opening...'}
        </button>
      </div>
    );
  }

  if (activeSession) {
    return (
      <div className="flex items-center gap-2 px-6">
        <AgentStatus
          status={activeSession.status}
          active={activeSessionIds.has(activeSession.id)}
        />
        <BootstrapIndicator status={bootstrapStatus} />
        <button
          onClick={handleStopAgent}
          className="p-1.5 bg-error-muted hover:bg-error-strong text-error rounded-md transition-colors"
          data-testid="close-terminal-button"
          title="Close Terminal"
          aria-label="Close Terminal"
        >
          <Square className={iconSize.xs} />
        </button>
      </div>
    );
  }

  if (errorSession) {
    return (
      <div className="flex items-center px-6">
        {confirmDialog}
        <RegisterTaskStart taskId={taskId} invoke={handleRestartAgent} />
        <button
          onClick={handleRestartAgent}
          className="px-2.5 py-1 bg-error-muted hover:bg-error-strong text-error text-label-sm rounded-md transition-colors inline-flex items-center"
          data-testid="agent-button"
        >
          <RotateCcw className={`${iconSize.xs} mr-1`} />
          Restart
        </button>
      </div>
    );
  }

  const isPlanDefault = agentLaunchMode === 'plan';
  const colorBg = isPlanDefault
    ? 'bg-claude hover:bg-claude-hover text-on-claude'
    : 'bg-accent hover:bg-accent-hover text-on-accent';
  const chevronBorder = isPlanDefault ? 'border-claude-hover' : 'border-accent-active';
  const MainIcon = isPlanDefault ? Sparkles : SquareTerminal;
  const mainLabel = isPlanDefault ? 'Claude Plan' : 'Open Terminal';

  const startDefault = () => handleLaunchAgent(isPlanDefault ? { planMode: true } : undefined);

  return (
    <div className="flex items-center px-6 relative" ref={launchMenuRef}>
      {confirmDialog}
      <RegisterTaskStart taskId={taskId} invoke={startDefault} />
      <div className="flex">
        <button
          onClick={startDefault}
          className={`px-2.5 py-1 ${colorBg} text-label-sm rounded-l-md transition-colors inline-flex items-center`}
          data-testid="agent-button"
        >
          <MainIcon className={`${iconSize.xs} mr-1`} />
          {mainLabel}
        </button>
        <button
          onClick={() => setLaunchMenuOpen((prev) => !prev)}
          className={`px-1 py-1 ${colorBg} border-l ${chevronBorder} text-label-sm rounded-r-md transition-colors`}
          data-testid="agent-menu-toggle"
          aria-label="Terminal options"
          aria-expanded={launchMenuOpen}
          aria-haspopup="menu"
        >
          <ChevronDown className={iconSize.xs} />
        </button>
      </div>
      {launchMenuOpen && (
        <div className="absolute top-full right-0 mt-1 bg-surface-overlay border border-edge-subtle rounded-md shadow-lg z-10 min-w-[180px] animate-slide-up">
          <button
            onClick={() => {
              setLaunchMenuOpen(false);
              setAgentLaunchMode('terminal');
              handleLaunchAgent();
            }}
            className="w-full text-left px-3 py-2 text-body-sm text-fg hover:bg-surface-hover rounded-t-md transition-colors inline-flex items-center justify-between"
            data-testid="launch-terminal"
          >
            Open Terminal
            {!isPlanDefault && <Check className={iconSize.xs} />}
          </button>
          <button
            onClick={() => {
              setLaunchMenuOpen(false);
              setAgentLaunchMode('plan');
              handleLaunchAgent({ planMode: true });
            }}
            className="w-full text-left px-3 py-2 text-body-sm text-fg hover:bg-surface-hover rounded-b-md transition-colors inline-flex items-center justify-between"
            data-testid="launch-plan-mode"
          >
            Claude Plan
            {isPlanDefault && <Check className={iconSize.xs} />}
          </button>
        </div>
      )}
    </div>
  );
}
