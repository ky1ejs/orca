import { contextBridge, ipcRenderer } from 'electron';
import type {
  DaemonStatusResult,
  WorktreeGetResult,
  WorktreeSafetyResult,
  WorktreeListResult,
  BootstrapStatusResult,
} from '../shared/daemon-protocol.js';

export interface AgentLaunchOptions {
  planMode?: boolean;
}

export interface TaskMetadata {
  displayId: string;
  title: string;
  description: string | null;
  projectName: string | null;
  workspaceSlug: string;
}

export interface AgentLaunchResult {
  success: boolean;
  sessionId?: string;
  worktreePath?: string;
  error?: { name: string; message: string; suggestion: string };
}

export interface OrcaAPI {
  platform: string;
  db: {
    getSessions: () => Promise<unknown[]>;
    getSessionsByTask: (taskId: string) => Promise<unknown[]>;
    getSession: (id: string) => Promise<unknown | undefined>;
    createSession: (input: {
      taskId?: string;
      pid?: number;
      status?: string;
      workingDirectory?: string;
    }) => Promise<unknown>;
    updateSession: (
      id: string,
      input: { pid?: number; status?: string; stoppedAt?: string },
    ) => Promise<unknown | undefined>;
    deleteSession: (id: string) => Promise<void>;
  };
  auth: {
    storeToken: (token: string) => Promise<void>;
    readToken: () => Promise<string | null>;
    clearToken: () => Promise<void>;
  };
  pty: {
    spawn: (sessionId: string, command: string, args: string[], cwd: string) => Promise<void>;
    write: (sessionId: string, data: string) => Promise<void>;
    resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
    kill: (sessionId: string) => Promise<void>;
    replay: (sessionId: string) => Promise<string>;
    snapshot: (sessionId: string, content: string) => Promise<void>;
    ack: (sessionId: string, bytes: number) => void;
    onData: (sessionId: string, cb: (data: string) => void) => () => void;
    onExit: (sessionId: string, cb: (exitCode: number) => void) => () => void;
  };
  settings: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
    // eslint-disable-next-line no-restricted-syntax -- settings store is intentionally schemaless
    getAll: () => Promise<Record<string, unknown>>;
  };
  fonts: {
    list: () => Promise<string[]>;
  };
  projectDir: {
    get: (projectId: string) => Promise<{ project_id: string; directory: string } | undefined>;
    set: (
      projectId: string,
      directory: string,
    ) => Promise<{ project_id: string; directory: string }>;
    delete: (projectId: string) => Promise<void>;
  };
  worktree: {
    get: (taskId: string) => Promise<WorktreeGetResult | null>;
    remove: (taskId: string, force?: boolean) => Promise<{ ok: boolean }>;
    safety: (taskId: string) => Promise<WorktreeSafetyResult | null>;
    list: () => Promise<WorktreeListResult[]>;
  };
  shell: {
    openPath: (dirPath: string) => Promise<void>;
    hasVscode: () => Promise<boolean>;
    openInVscode: (dirPath: string) => Promise<void>;
  };
  files: {
    /** Asks where to save `data` and writes it there. Resolves false if the user cancels. */
    save: (suggestedName: string, data: Uint8Array) => Promise<boolean>;
  };
  perf: {
    log: (msg: string) => void;
  };
  daemon: {
    getStatus: () => Promise<DaemonStatusResult>;
  };
  agent: {
    launch: (
      taskId: string,
      workingDirectory: string,
      options?: AgentLaunchOptions,
      metadata?: TaskMetadata,
    ) => Promise<AgentLaunchResult>;
    stop: (sessionId: string) => Promise<void>;
    restart: (
      taskId: string,
      sessionId: string,
      workingDirectory: string,
      options?: AgentLaunchOptions,
      metadata?: TaskMetadata,
    ) => Promise<AgentLaunchResult>;
    status: (sessionId: string) => Promise<string | null>;
  };
  bootstrap: {
    status: (worktreePath: string) => Promise<BootstrapStatusResult>;
  };
  lifecycle: {
    onSessionsDied: (cb: (sessionIds: string[]) => void) => () => void;
    onInterruptedSessions: (cb: (count: number) => void) => () => void;
    onSessionStatusChanged: (cb: (sessionId: string, status: string) => void) => () => void;
    onSessionActivityChanged: (cb: (sessionId: string, active: boolean) => void) => () => void;
    onBootstrapOutput: (cb: (worktreePath: string, lines: string[]) => void) => () => void;
    onBootstrapCompleted: (cb: (worktreePath: string) => void) => () => void;
    onBootstrapFailed: (cb: (worktreePath: string, error: string) => void) => () => void;
    onDaemonReconnected: (cb: () => void) => () => void;
    onDaemonDisconnected: (cb: () => void) => () => void;
    onProtocolUpdateRequired: (cb: (activeSessions: number) => void) => () => void;
    forceRestartDaemon: () => Promise<void>;
  };
  github: {
    onInstallationCallback: (
      cb: (data: { installationId: number; workspaceId: string }) => void,
    ) => () => void;
  };
  taskLinks: {
    /** The display ID from the last `orca://task/` link, once; null when none waits. */
    takePending: () => Promise<string | null>;
    /** Called when an `orca://task/` link arrives while the app is running. */
    onPending: (cb: () => void) => () => void;
  };
  updates: {
    onUpdateReady: (cb: (version: string) => void) => () => void;
    onUpdateError: (cb: (message: string) => void) => () => void;
    install: () => Promise<void>;
  };
}

const api: OrcaAPI = {
  platform: process.platform,
  db: {
    getSessions: () => ipcRenderer.invoke('db:getSessions'),
    getSessionsByTask: (taskId) => ipcRenderer.invoke('db:getSessionsByTask', taskId),
    getSession: (id) => ipcRenderer.invoke('db:getSession', id),
    createSession: (input) => ipcRenderer.invoke('db:createSession', input),
    updateSession: (id, input) => ipcRenderer.invoke('db:updateSession', id, input),
    deleteSession: (id) => ipcRenderer.invoke('db:deleteSession', id),
  },
  auth: {
    storeToken: (token) => ipcRenderer.invoke('auth:storeToken', token),
    readToken: () => ipcRenderer.invoke('auth:readToken'),
    clearToken: () => ipcRenderer.invoke('auth:clearToken'),
  },
  pty: {
    spawn: (sessionId, command, args, cwd) =>
      ipcRenderer.invoke('pty:spawn', sessionId, command, args, cwd),
    write: (sessionId, data) => ipcRenderer.invoke('pty:write', sessionId, data),
    resize: (sessionId, cols, rows) => ipcRenderer.invoke('pty:resize', sessionId, cols, rows),
    kill: (sessionId) => ipcRenderer.invoke('pty:kill', sessionId),
    replay: (sessionId) => ipcRenderer.invoke('pty:replay', sessionId),
    snapshot: (sessionId, content) => ipcRenderer.invoke('pty:snapshot', sessionId, content),
    ack: (sessionId, bytes) => ipcRenderer.send('pty:ack', sessionId, bytes),
    onData: (sessionId, cb) => {
      const channel = `pty:data:${sessionId}`;
      const listener = (_event: unknown, data: string) => cb(data);
      ipcRenderer.on(channel, listener);
      return () => {
        ipcRenderer.removeListener(channel, listener);
      };
    },
    onExit: (sessionId, cb) => {
      const channel = `pty:exit:${sessionId}`;
      const listener = (_event: unknown, exitCode: number) => cb(exitCode);
      ipcRenderer.on(channel, listener);
      return () => {
        ipcRenderer.removeListener(channel, listener);
      };
    },
  },
  settings: {
    get: (key) => ipcRenderer.invoke('settings:get', key),
    set: (key, value) => ipcRenderer.invoke('settings:set', key, value),
    getAll: () => ipcRenderer.invoke('settings:getAll'),
  },
  fonts: {
    list: () => ipcRenderer.invoke('fonts:list'),
  },
  projectDir: {
    get: (projectId) => ipcRenderer.invoke('projectDir:get', projectId),
    set: (projectId, directory) => ipcRenderer.invoke('projectDir:set', projectId, directory),
    delete: (projectId) => ipcRenderer.invoke('projectDir:delete', projectId),
  },
  worktree: {
    get: (taskId) => ipcRenderer.invoke('worktree:get', taskId),
    remove: (taskId, force) => ipcRenderer.invoke('worktree:remove', taskId, force),
    safety: (taskId) => ipcRenderer.invoke('worktree:safety', taskId),
    list: () => ipcRenderer.invoke('worktree:list'),
  },
  shell: {
    openPath: (dirPath) => ipcRenderer.invoke('shell:openPath', dirPath),
    hasVscode: () => ipcRenderer.invoke('shell:hasVscode'),
    openInVscode: (dirPath) => ipcRenderer.invoke('shell:openInVscode', dirPath),
  },
  files: {
    save: (suggestedName, data) => ipcRenderer.invoke('file:save', suggestedName, data),
  },
  perf: {
    log: (msg) => ipcRenderer.send('perf:log', msg),
  },
  daemon: {
    getStatus: () => ipcRenderer.invoke('daemon:status'),
  },
  agent: {
    launch: (taskId, workingDirectory, options, metadata) =>
      ipcRenderer.invoke('agent:launch', taskId, workingDirectory, options, metadata),
    stop: (sessionId) => ipcRenderer.invoke('agent:stop', sessionId),
    restart: (taskId, sessionId, workingDirectory, options, metadata) =>
      ipcRenderer.invoke('agent:restart', taskId, sessionId, workingDirectory, options, metadata),
    status: (sessionId) => ipcRenderer.invoke('agent:status', sessionId),
  },
  bootstrap: {
    status: (worktreePath) => ipcRenderer.invoke('bootstrap:status', worktreePath),
  },
  lifecycle: {
    onSessionsDied: (cb) => {
      const listener = (_event: unknown, sessionIds: string[]) => cb(sessionIds);
      ipcRenderer.on('pid-sweep:sessions-died', listener);
      return () => {
        ipcRenderer.removeListener('pid-sweep:sessions-died', listener);
      };
    },
    onInterruptedSessions: (cb) => {
      const listener = (_event: unknown, count: number) => cb(count);
      ipcRenderer.on('startup:interrupted-sessions', listener);
      return () => {
        ipcRenderer.removeListener('startup:interrupted-sessions', listener);
      };
    },
    onSessionStatusChanged: (cb) => {
      const listener = (_event: unknown, data: { sessionId: string; status: string }) =>
        cb(data.sessionId, data.status);
      ipcRenderer.on('session:status-changed', listener);
      return () => {
        ipcRenderer.removeListener('session:status-changed', listener);
      };
    },
    onSessionActivityChanged: (cb) => {
      const listener = (_event: unknown, data: { sessionId: string; active: boolean }) =>
        cb(data.sessionId, data.active);
      ipcRenderer.on('session:activity-changed', listener);
      return () => {
        ipcRenderer.removeListener('session:activity-changed', listener);
      };
    },
    onBootstrapOutput: (cb) => {
      const listener = (_event: unknown, data: { worktreePath: string; lines: string[] }) =>
        cb(data.worktreePath, data.lines);
      ipcRenderer.on('bootstrap:output', listener);
      return () => {
        ipcRenderer.removeListener('bootstrap:output', listener);
      };
    },
    onBootstrapCompleted: (cb) => {
      const listener = (_event: unknown, data: { worktreePath: string }) => cb(data.worktreePath);
      ipcRenderer.on('bootstrap:completed', listener);
      return () => {
        ipcRenderer.removeListener('bootstrap:completed', listener);
      };
    },
    onBootstrapFailed: (cb) => {
      const listener = (_event: unknown, data: { worktreePath: string; error: string }) =>
        cb(data.worktreePath, data.error);
      ipcRenderer.on('bootstrap:failed', listener);
      return () => {
        ipcRenderer.removeListener('bootstrap:failed', listener);
      };
    },
    onDaemonReconnected: (cb) => {
      const listener = () => cb();
      ipcRenderer.on('daemon:reconnected', listener);
      return () => {
        ipcRenderer.removeListener('daemon:reconnected', listener);
      };
    },
    onDaemonDisconnected: (cb) => {
      const listener = () => cb();
      ipcRenderer.on('daemon:disconnected', listener);
      return () => {
        ipcRenderer.removeListener('daemon:disconnected', listener);
      };
    },
    onProtocolUpdateRequired: (cb) => {
      const listener = (_event: unknown, activeSessions: number) => cb(activeSessions);
      ipcRenderer.on('daemon:protocol-update-required', listener);
      return () => {
        ipcRenderer.removeListener('daemon:protocol-update-required', listener);
      };
    },
    forceRestartDaemon: () => ipcRenderer.invoke('daemon:force-restart'),
  },
  github: {
    onInstallationCallback: (cb) => {
      const listener = (_event: unknown, data: { installationId: number; workspaceId: string }) =>
        cb(data);
      ipcRenderer.on('github:installation-callback', listener);
      return () => {
        ipcRenderer.removeListener('github:installation-callback', listener);
      };
    },
  },
  taskLinks: {
    takePending: () => ipcRenderer.invoke('taskLink:take'),
    onPending: (cb) => {
      const listener = () => cb();
      ipcRenderer.on('taskLink:pending', listener);
      return () => {
        ipcRenderer.removeListener('taskLink:pending', listener);
      };
    },
  },
  updates: {
    onUpdateReady: (cb) => {
      const listener = (_event: unknown, version: string) => cb(version);
      ipcRenderer.on('update:ready', listener);
      return () => {
        ipcRenderer.removeListener('update:ready', listener);
      };
    },
    onUpdateError: (cb) => {
      const listener = (_event: unknown, message: string) => cb(message);
      ipcRenderer.on('update:error', listener);
      return () => {
        ipcRenderer.removeListener('update:error', listener);
      };
    },
    install: () => ipcRenderer.invoke('update:install'),
  },
};

contextBridge.exposeInMainWorld('orca', api);
