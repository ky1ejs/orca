import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { registerIpcHandlers } from './ipc/handlers.js';
import { IPC_CHANNELS } from './ipc/channels.js';
import { resolveColorScheme } from './config/theme.js';
import { DaemonClient } from './daemon/client.js';
import { DaemonConnector } from './daemon/connector.js';
import type { EnsureRunningResult } from './daemon/connector.js';
import { readToken } from './pty/auth.js';
import { initAutoUpdater, installUpdate, checkForUpdates } from './updater.js';
import { initAppMenu, setCheckForUpdatesState } from './menu.js';
import { DAEMON_EVENTS, DAEMON_METHODS } from '../shared/daemon-protocol.js';
import type {
  PtyDataEvent,
  PtyExitEvent,
  PidSweepSessionsDiedEvent,
  SessionStatusChangedEvent,
  SessionActivityChangedEvent,
  BootstrapOutputEvent,
  BootstrapCompletedEvent,
  BootstrapFailedEvent,
  SessionsRestoreAllResult,
} from '../shared/daemon-protocol.js';
import { logger } from './logger.js';
import { exportDiagnostics } from './diagnostics.js';
import { DockBadgeManager } from './dock-badge.js';
import { TrayManager } from './tray-manager.js';
import { isAllowedExternalUrl } from './external-links.js';
import { parseTaskLink, setPendingTaskLink, takePendingTaskLink } from './task-links.js';

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', err);
});
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', reason);
});

const iconPath = path.join(__dirname, '../../resources/icon.icns');

if (process.env.NODE_ENV === 'development') {
  const defaultUserData = app.getPath('userData');
  app.setPath('userData', `${defaultUserData} Dev`);
}

// Register orca:// custom protocol for deep linking (e.g. GitHub OAuth callback)
app.setAsDefaultProtocolClient('orca');

// Handle orca:// URLs on macOS. A link that launches the app arrives before
// the window exists; the renderer takes it once it has signed in.
app.on('open-url', (event, url) => {
  event.preventDefault();
  const taskDisplayId = parseTaskLink(url);
  if (taskDisplayId) {
    setPendingTaskLink(taskDisplayId);
    if (app.isReady()) {
      showMainWindow();
      sendToAllWindows(IPC_CHANNELS.TASK_LINK_PENDING);
    }
    return;
  }
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'github' && parsed.pathname === '/callback') {
      const installationId = parsed.searchParams.get('installation_id');
      const workspaceId = parsed.searchParams.get('workspaceId');
      if (installationId && workspaceId) {
        sendToAllWindows(IPC_CHANNELS.GITHUB_INSTALLATION_CALLBACK, {
          installationId: Number(installationId),
          workspaceId,
        });
      }
    }
  } catch {
    logger.warn(`Failed to parse deep link URL: ${url}`);
  }
});

let mainWindow: BrowserWindow | null = null;
let daemonClient: DaemonClient | null = null;
let daemonConnector: DaemonConnector | null = null;
let cleanupDaemonEvents: (() => void) | null = null;
const dockBadge = new DockBadgeManager();
const trayIconPath = path.join(__dirname, '../../resources/orcaTemplate.png');
const trayManager = new TrayManager(trayIconPath, () => createWindow());

/** Brings the main window forward, opening it if it was closed. */
function showMainWindow() {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: iconPath,
    backgroundColor: resolveColorScheme() === 'dark' ? '#0e0d0c' : '#f7f6f3',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // Open links in the default browser instead of inside Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) shell.openExternal(url);
    else logger.warn(`Refused to open link with a disallowed scheme: ${url}`);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (isAllowedExternalUrl(url)) shell.openExternal(url);
    else logger.warn(`Refused to open link with a disallowed scheme: ${url}`);
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }
}

function sendToAllWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args);
  }
}

/**
 * Forward daemon events to the renderer process via Electron IPC.
 * Returns an unsubscribe function to clean up before re-registering.
 */
function setupDaemonEventForwarding(client: DaemonClient): void {
  // Clean up previous subscriptions to avoid duplicate handlers on reconnect
  cleanupDaemonEvents?.();

  const unsub1 = client.subscribe(DAEMON_EVENTS.PTY_DATA, (params) => {
    const { sessionId, data } = params as PtyDataEvent;
    sendToAllWindows(`pty:data:${sessionId}`, data);
  });

  const unsub2 = client.subscribe(DAEMON_EVENTS.PTY_EXIT, (params) => {
    const { sessionId, exitCode } = params as PtyExitEvent;
    const exitStatus = exitCode === 0 ? 'EXITED' : 'ERROR';
    dockBadge.handleStatusChange(sessionId, exitStatus);
    trayManager.handleStatusChange(sessionId, exitStatus);
    sendToAllWindows(`pty:exit:${sessionId}`, exitCode);
  });

  const unsub3 = client.subscribe(DAEMON_EVENTS.PID_SWEEP_SESSIONS_DIED, (params) => {
    const { sessionIds } = params as PidSweepSessionsDiedEvent;
    dockBadge.handleSessionsDied(sessionIds);
    trayManager.handleSessionsDied(sessionIds);
    sendToAllWindows('pid-sweep:sessions-died', sessionIds);
  });

  const unsub4 = client.subscribe(DAEMON_EVENTS.SESSION_STATUS_CHANGED, (params) => {
    const { sessionId, status } = params as SessionStatusChangedEvent;
    dockBadge.handleStatusChange(sessionId, status);
    trayManager.handleStatusChange(sessionId, status);
    sendToAllWindows('session:status-changed', { sessionId, status });
  });

  const unsub5 = client.subscribe(DAEMON_EVENTS.SESSION_ACTIVITY_CHANGED, (params) => {
    const { sessionId, active } = params as SessionActivityChangedEvent;
    trayManager.handleActivityChange(sessionId, active);
    sendToAllWindows('session:activity-changed', { sessionId, active });
  });

  const unsub6 = client.subscribe(DAEMON_EVENTS.BOOTSTRAP_OUTPUT, (params) => {
    const p = params as BootstrapOutputEvent;
    sendToAllWindows('bootstrap:output', p);
  });

  const unsub7 = client.subscribe(DAEMON_EVENTS.BOOTSTRAP_COMPLETED, (params) => {
    const p = params as BootstrapCompletedEvent;
    sendToAllWindows('bootstrap:completed', p);
  });

  const unsub8 = client.subscribe(DAEMON_EVENTS.BOOTSTRAP_FAILED, (params) => {
    const p = params as BootstrapFailedEvent;
    sendToAllWindows('bootstrap:failed', p);
  });

  cleanupDaemonEvents = () => {
    unsub1();
    unsub2();
    unsub3();
    unsub4();
    unsub5();
    unsub6();
    unsub7();
    unsub8();
  };
}

/**
 * Push the auth token from safeStorage to the daemon.
 */
async function pushTokenToDaemon(client: DaemonClient): Promise<void> {
  const token = await readToken();
  if (token) {
    try {
      await client.request(DAEMON_METHODS.AUTH_SET_TOKEN, { token });
    } catch {
      // Daemon may not be ready yet
    }
  }
}

/**
 * Re-subscribe to all active sessions so PTY data flows after reconnect.
 * Uses a single atomic daemon request instead of N+1 round trips.
 */
async function resubscribeToActiveSessions(client: DaemonClient): Promise<void> {
  try {
    const { sessions } = (await client.request(
      DAEMON_METHODS.SESSIONS_RESTORE_ALL,
    )) as SessionsRestoreAllResult;
    dockBadge.initFromSessions(sessions);
    trayManager.initFromSessions(sessions);
  } catch {
    // Best effort — sessions may not exist
  }
}

app.whenReady().then(async () => {
  // Set dock icon on macOS
  try {
    app.dock?.setIcon(iconPath);
  } catch (err) {
    logger.warn(`Failed to set dock icon: ${err}`);
  }

  // Create and connect to daemon
  daemonClient = new DaemonClient();
  daemonConnector = new DaemonConnector(daemonClient);

  let startupResult: EnsureRunningResult = {
    reconnected: false,
    activeSessions: 0,
    pendingProtocolUpdate: false,
  };

  try {
    startupResult = await daemonConnector.ensureRunning();
    logger.info('Connected to PTY daemon');
  } catch (err) {
    logger.error('Failed to connect to daemon', err);
    dialog.showErrorBox(
      'Daemon Error',
      'Failed to start the PTY daemon. Terminal sessions will not work.',
    );
  }

  // Forward daemon events to renderer
  setupDaemonEventForwarding(daemonClient);

  // Push auth token to daemon
  await pushTokenToDaemon(daemonClient);

  // Re-subscribe to active sessions if reconnecting to existing daemon
  if (startupResult.reconnected) {
    await resubscribeToActiveSessions(daemonClient);
  }

  // Handle reconnection
  daemonConnector.setOnReconnect(async () => {
    logger.info('Reconnected to PTY daemon');
    setupDaemonEventForwarding(daemonClient!);
    await pushTokenToDaemon(daemonClient!);
    await resubscribeToActiveSessions(daemonClient!);
    sendToAllWindows('daemon:reconnected');
  });

  daemonConnector.setOnDisconnect(() => {
    logger.info('Disconnected from PTY daemon');
    dockBadge.clear();
    trayManager.clear();
    sendToAllWindows('daemon:disconnected');
  });

  // Register IPC handlers (proxy to daemon)
  registerIpcHandlers(daemonClient, daemonConnector);

  // App menu (before auto-updater so menu exists when first check fires)
  initAppMenu({ onCheckForUpdates: checkForUpdates, onExportDiagnostics: exportDiagnostics });

  // Auto-update — no more session termination warning!
  initAutoUpdater(setCheckForUpdatesState);
  ipcMain.handle(IPC_CHANNELS.UPDATE_INSTALL, () => {
    installUpdate();
  });

  ipcMain.handle(IPC_CHANNELS.TASK_LINK_TAKE, () => takePendingTaskLink());

  createWindow();

  // Notify renderer after window is ready
  if (startupResult.reconnected && startupResult.activeSessions > 0) {
    mainWindow!.webContents.once('did-finish-load', () => {
      if (startupResult.pendingProtocolUpdate) {
        // Breaking protocol change — tell the renderer so it can prompt the user
        mainWindow!.webContents.send(
          'daemon:protocol-update-required',
          startupResult.activeSessions,
        );
      } else {
        mainWindow!.webContents.send('startup:interrupted-sessions', startupResult.activeSessions);
      }
    });
  }

  // Handle user confirming daemon restart after protocol update
  ipcMain.handle('daemon:force-restart', async () => {
    await daemonConnector!.forceRestart();
    setupDaemonEventForwarding(daemonClient!);
    await pushTokenToDaemon(daemonClient!);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  dockBadge.clear();
  trayManager.clear();
  daemonConnector?.stopReconnection();

  // Just disconnect — never tell the daemon to shut down.
  // The daemon's idle timeout (5 min with 0 clients + 0 active sessions)
  // handles cleanup. This prevents one instance from killing another's sessions.
  daemonClient?.disconnect();
});
