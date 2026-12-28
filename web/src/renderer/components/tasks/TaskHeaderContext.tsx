import {
  createContext,
  useContext,
  useMemo,
  useState,
  useRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { TerminalSessionInfo } from '../../hooks/useTerminalSessions.js';

interface TaskHeaderControls {
  displayId: string;
  taskId: string;
  activeSession: TerminalSessionInfo | undefined;
  errorSession: TerminalSessionInfo | undefined;
  projectDirectory: string | null;
  refreshSessions: () => void;
  buildMetadata: () => {
    displayId: string;
    title: string;
    description: string | null;
    projectName: string | null;
    workspaceSlug: string;
    isExternal: boolean;
  };
  onAgentError: (error: { message: string; suggestion: string } | null) => void;
}

type SetTaskHeaderControls = Dispatch<SetStateAction<TaskHeaderControls | null>>;

interface TaskHeaderContextValue {
  controls: TaskHeaderControls | null;
  startAction: { current: { taskId: string; invoke: () => void } | null };
  setControls: SetTaskHeaderControls;
  launching: boolean;
  setLaunching: (value: boolean) => void;
}

const TaskHeaderContext = createContext<TaskHeaderContextValue | null>(null);

export function TaskHeaderProvider({ children }: { children: ReactNode }) {
  const [controls, setControls] = useState<TaskHeaderControls | null>(null);
  const [launching, setLaunching] = useState(false);
  const startAction = useRef<TaskHeaderContextValue['startAction']['current']>(null);
  const value = useMemo(
    () => ({ controls, setControls, launching, setLaunching, startAction }),
    [controls, launching],
  );
  return <TaskHeaderContext.Provider value={value}>{children}</TaskHeaderContext.Provider>;
}

export function useTaskHeaderControls(): TaskHeaderControls | null {
  const ctx = useContext(TaskHeaderContext);
  return ctx?.controls ?? null;
}

export function useSetTaskHeaderControls(): SetTaskHeaderControls {
  const ctx = useContext(TaskHeaderContext);
  if (!ctx) {
    throw new Error('useSetTaskHeaderControls must be used within a TaskHeaderProvider');
  }
  return ctx.setControls;
}

export function useTaskLaunching(): { launching: boolean; setLaunching: (value: boolean) => void } {
  const ctx = useContext(TaskHeaderContext);
  if (!ctx) {
    return { launching: false, setLaunching: () => {} };
  }
  return { launching: ctx.launching, setLaunching: ctx.setLaunching };
}

export function useTaskStartAction() {
  return useContext(TaskHeaderContext)?.startAction;
}
