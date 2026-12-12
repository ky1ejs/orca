import { useEffect, useState } from 'react';
import { useWorkspace } from '../workspace/context.js';
import { useToast } from '../components/toast/ToastProvider.js';
import { usePlatform } from '../platform/usePlatform.js';
import { normalizeDisplayId } from '../../shared/task-links.js';
import { useOpenTaskByDisplayId } from './useOpenTask.js';

const TASK_QUERY_PARAM = 'task';

/**
 * Reads `?task=ORCA-42` from the web app's address and removes it, so a reload
 * doesn't open the task again. The backend's task link page sends PR readers
 * here. Returns the display ID upper-cased, or null.
 */
export function takeTaskFromLocation(): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(TASK_QUERY_PARAM);
  if (value === null) return null;
  url.searchParams.delete(TASK_QUERY_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return normalizeDisplayId(value);
}

/**
 * Opens tasks from task links: `orca://task/ID` in the desktop app and
 * `?task=ID` in the web app. Switches to the task's workspace first. Mounted
 * once, inside the signed-in app.
 */
export function useTaskLinks(): void {
  const platform = usePlatform();
  const openTask = useOpenTaskByDisplayId();
  const { workspaces, currentWorkspace, switchWorkspace, loading } = useWorkspace();
  const { addToast } = useToast();
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (platform.kind === 'browser') {
      const displayId = takeTaskFromLocation();
      if (displayId) setPending(displayId);
      return;
    }
    const take = () => {
      void platform.orca.taskLinks.takePending().then((displayId) => {
        if (displayId) setPending(displayId);
      });
    };
    take();
    return platform.orca.taskLinks.onPending(take);
  }, [platform]);

  useEffect(() => {
    if (!pending || (loading && workspaces.length === 0)) return;
    const displayId = pending;
    setPending(null);

    // A display ID is its workspace's slug, upper-cased, and the task number.
    const slug = displayId.replace(/-\d+$/, '');
    const workspace = workspaces.find((w) => w.slug.toUpperCase() === slug);
    if (!workspace) {
      addToast({
        message: `Can't open ${displayId}: it isn't in any of your workspaces.`,
        type: 'warning',
        autoDismissMs: 6000,
      });
      return;
    }
    if (currentWorkspace?.id !== workspace.id) switchWorkspace(workspace.slug);

    void openTask(displayId, workspace.id).then((opened) => {
      if (!opened) {
        addToast({
          message: `Can't open ${displayId}: the task wasn't found.`,
          type: 'warning',
          autoDismissMs: 6000,
        });
      }
    });
  }, [pending, loading, workspaces, currentWorkspace, switchWorkspace, openTask, addToast]);
}
