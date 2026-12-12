// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const navigate = vi.fn();
const switchWorkspace = vi.fn();
const addToast = vi.fn();
const query = vi.fn();
let platform: unknown = { kind: 'browser' };

const workspaceState = {
  workspaces: [
    { id: 'ws-orca', slug: 'orca', name: 'Orca' },
    { id: 'ws-pillar', slug: 'pillar', name: 'Pillar' },
  ],
  currentWorkspace: { id: 'ws-orca', slug: 'orca', name: 'Orca' },
  loading: false,
};

vi.mock('urql', () => ({ useClient: () => ({ query }) }));
vi.mock('../navigation/context.js', () => ({ useNavigation: () => ({ navigate }) }));
vi.mock('../workspace/context.js', () => ({
  useWorkspace: () => ({ ...workspaceState, switchWorkspace }),
}));
vi.mock('../components/toast/ToastProvider.js', () => ({ useToast: () => ({ addToast }) }));
vi.mock('../platform/usePlatform.js', () => ({ usePlatform: () => platform }));

const { takeTaskFromLocation, useTaskLinks } = await import('./useTaskLinks.js');

function taskResult(task: unknown) {
  return { toPromise: () => Promise.resolve({ data: { taskByDisplayId: task } }) };
}

beforeEach(() => {
  platform = { kind: 'browser' };
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('takeTaskFromLocation', () => {
  it('reads ?task= and removes it from the address', () => {
    window.history.replaceState(null, '', '/?task=pillar-12&x=1#top');
    expect(takeTaskFromLocation()).toBe('PILLAR-12');
    expect(window.location.search).toBe('?x=1');
    expect(window.location.hash).toBe('#top');
  });

  it('returns null without a valid display ID', () => {
    expect(takeTaskFromLocation()).toBeNull();
    window.history.replaceState(null, '', '/?task=nope');
    expect(takeTaskFromLocation()).toBeNull();
    expect(window.location.search).toBe('');
  });
});

describe('useTaskLinks', () => {
  it('switches to the task workspace and opens the task from ?task=', async () => {
    window.history.replaceState(null, '', '/?task=PILLAR-12');
    query.mockReturnValue(
      taskResult({ id: 'task-12', projectId: 'p1', project: { id: 'p1', name: 'Inbox' } }),
    );

    renderHook(() => useTaskLinks());

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        view: 'task',
        id: 'task-12',
        projectId: 'p1',
        projectName: 'Inbox',
      }),
    );
    expect(switchWorkspace).toHaveBeenCalledWith('pillar');
    expect(query).toHaveBeenCalledWith(expect.anything(), {
      displayId: 'PILLAR-12',
      workspaceId: 'ws-pillar',
    });
  });

  it('opens a task the desktop app received as an orca:// link', async () => {
    let onPending: () => void = () => {};
    const takePending = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('ORCA-3');
    platform = {
      kind: 'electron',
      orca: {
        taskLinks: {
          takePending,
          onPending: (cb: () => void) => {
            onPending = cb;
            return () => {};
          },
        },
      },
    };
    query.mockReturnValue(taskResult({ id: 'task-3', projectId: null, project: null }));

    renderHook(() => useTaskLinks());
    await waitFor(() => expect(takePending).toHaveBeenCalledTimes(1));
    expect(navigate).not.toHaveBeenCalled();

    onPending();

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        view: 'task',
        id: 'task-3',
        projectId: undefined,
        projectName: undefined,
      }),
    );
    expect(switchWorkspace).not.toHaveBeenCalled();
  });

  it('says so when the task is in a workspace the user is not in', async () => {
    window.history.replaceState(null, '', '/?task=SECRET-1');

    renderHook(() => useTaskLinks());

    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('SECRET-1') }),
      ),
    );
    expect(query).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says so when the task is not found', async () => {
    window.history.replaceState(null, '', '/?task=ORCA-999');
    query.mockReturnValue(taskResult(null));

    renderHook(() => useTaskLinks());

    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining("wasn't found") }),
      ),
    );
    expect(navigate).not.toHaveBeenCalled();
  });
});
