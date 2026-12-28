// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { NavigationProvider, useNameCurrentPage, useNavigation } from './context.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function TestNavigationConsumer() {
  const { current, navigate, replace, goToParent, canGoToParent, goBack, goForward } =
    useNavigation();
  return (
    <div>
      <div data-testid="view">{current.view}</div>
      <div data-testid="id">{current.id ?? 'none'}</div>
      <div data-testid="can-go-to-parent">{canGoToParent ? 'yes' : 'no'}</div>
      <div data-testid="display-id">{current.displayId ?? 'none'}</div>
      <div data-testid="tab">{current.tab ?? 'none'}</div>
      <button onClick={() => navigate({ view: 'project', id: 'p1', projectName: 'Project One' })}>
        Go to Project
      </button>
      <button
        onClick={() =>
          navigate({
            view: 'task',
            id: 't1',
            projectId: 'p1',
            projectName: 'Project One',
            taskName: 'Task One',
          })
        }
      >
        Go to Task
      </button>
      <button onClick={() => navigate({ view: 'my-tasks' })}>Go to My Tasks</button>
      <button
        onClick={() =>
          navigate({
            view: 'task',
            id: 't2',
            projectId: 'p1',
            projectName: 'Project One',
            taskName: 'Task Two',
            fromView: 'my-tasks',
          })
        }
      >
        Go to Task from My Tasks
      </button>
      <button onClick={() => navigate({ view: 'decision', id: 'd1', displayId: 'ORCA-D1' })}>
        Go to Decision
      </button>
      <button onClick={() => navigate({ view: 'settings' })}>Go to Settings</button>
      <button onClick={() => navigate({ view: 'settings', tab: 'members' })}>Go to Members</button>
      <button onClick={() => navigate({ view: 'task', id: 't1', tab: 'graph' })}>
        Go to Task Graph
      </button>
      <button onClick={() => replace({ ...current, displayId: 'ORCA-1' })}>Name Task</button>
      <button onClick={goToParent}>Go to Parent</button>
      <button onClick={goBack}>Go Back</button>
      <button onClick={goForward}>Go Forward</button>
    </div>
  );
}

describe('NavigationProvider', () => {
  it('starts with Home', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(screen.getByTestId('view')).toHaveTextContent('home');
    expect(screen.getByTestId('id')).toHaveTextContent('none');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });

  it('navigates to a project view', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Project').click();
    });

    expect(screen.getByTestId('view')).toHaveTextContent('project');
    expect(screen.getByTestId('id')).toHaveTextContent('p1');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('yes');
  });

  it('navigates to a task view', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Task').click();
    });

    expect(screen.getByTestId('view')).toHaveTextContent('task');
    expect(screen.getByTestId('id')).toHaveTextContent('t1');
  });

  it('goes to parent view from project', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Project').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('project');

    act(() => {
      screen.getByText('Go to Parent').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('initiatives');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });

  it('does not go to parent past the initial view', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Parent').click();
    });

    expect(screen.getByTestId('view')).toHaveTextContent('home');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });

  it('navigates up the hierarchy correctly', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    // Navigate: Home -> project -> task
    act(() => {
      screen.getByText('Go to Project').click();
    });
    act(() => {
      screen.getByText('Go to Task').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('task');

    // Go to parent (task -> project)
    act(() => {
      screen.getByText('Go to Parent').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('project');
    expect(screen.getByTestId('id')).toHaveTextContent('p1');

    // Go to parent (project -> initiatives)
    act(() => {
      screen.getByText('Go to Parent').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('initiatives');
  });

  it('navigates to my-tasks view', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to My Tasks').click();
    });

    expect(screen.getByTestId('view')).toHaveTextContent('my-tasks');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });

  it('goes to my-tasks from task with fromView', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Task from My Tasks').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('task');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('yes');

    act(() => {
      screen.getByText('Go to Parent').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('my-tasks');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });

  it('goes from a decision up to the decisions page', () => {
    render(
      <NavigationProvider>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    act(() => {
      screen.getByText('Go to Decision').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('decision');

    act(() => {
      screen.getByText('Go to Parent').click();
    });
    expect(screen.getByTestId('view')).toHaveTextContent('decisions');
    expect(screen.getByTestId('can-go-to-parent')).toHaveTextContent('no');
  });
});

const pathname = () => window.location.pathname;

function renderIn(slug: string | null = 'orca', props: Record<string, unknown> = {}) {
  return render(
    <NavigationProvider workspaceSlug={slug} {...props}>
      <TestNavigationConsumer />
    </NavigationProvider>,
  );
}

function click(name: string) {
  act(() => {
    screen.getByText(name).click();
  });
}

describe('Navigation address', () => {
  it('gives each page its own address', () => {
    renderIn();
    expect(pathname()).toBe('/orca/home');

    click('Go to Project');
    expect(pathname()).toBe('/orca/projects/p1');

    click('Go to Task');
    expect(pathname()).toBe('/orca/tasks/t1');

    click('Go to Task Graph');
    expect(pathname()).toBe('/orca/tasks/t1/graph');

    click('Go to My Tasks');
    expect(pathname()).toBe('/orca/my-tasks');

    click('Go to Members');
    expect(pathname()).toBe('/orca/settings/members');
  });

  it('uses the display ID in the address once it is known, without a history step', () => {
    renderIn();
    click('Go to Task');
    const length = window.history.length;

    click('Name Task');

    expect(pathname()).toBe('/orca/tasks/ORCA-1');
    expect(window.history.length).toBe(length);
  });

  it('adds no history step for the page that is already open', () => {
    renderIn();
    click('Go to Project');
    const length = window.history.length;

    click('Go to Project');

    expect(window.history.length).toBe(length);
  });

  it('keeps a known display ID when the same task opens again by ID', () => {
    renderIn();
    click('Go to Task');
    click('Name Task');

    click('Go to Task');

    expect(screen.getByTestId('display-id')).toHaveTextContent('ORCA-1');
    expect(pathname()).toBe('/orca/tasks/ORCA-1');
  });

  it('opens the page a link names', () => {
    window.history.replaceState(null, '', '/orca/tasks/orca-42/graph');
    renderIn();

    expect(screen.getByTestId('view')).toHaveTextContent('task');
    expect(screen.getByTestId('display-id')).toHaveTextContent('ORCA-42');
    expect(screen.getByTestId('tab')).toHaveTextContent('graph');
    expect(pathname()).toBe('/orca/tasks/ORCA-42/graph');
  });

  it('opens the same page after a reload', () => {
    const { unmount } = renderIn();
    click('Go to Project');
    unmount();

    renderIn();

    expect(screen.getByTestId('view')).toHaveTextContent('project');
    expect(screen.getByTestId('id')).toHaveTextContent('p1');
  });

  it('puts the workspace in the address once it loads, keeping the query', () => {
    window.history.replaceState(null, '', '/?task=ORCA-1');
    const { rerender } = renderIn(null);

    rerender(
      <NavigationProvider workspaceSlug="orca">
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(pathname()).toBe('/orca/home');
    expect(window.location.search).toBe('?task=ORCA-1');
  });

  it.each([
    ['path', '/', '/orca/home'],
    ['hash', '/index.html', '/index.html#/orca/home'],
  ] as const)('restores old unscoped %s history to Home', (addressMode, initialUrl, homeUrl) => {
    const legacy = { orcaNav: { entry: { view: 'initiatives' }, index: 2 } };
    window.history.replaceState(legacy, '', initialUrl);
    const { rerender } = renderIn(null, { addressMode });

    expect(screen.getByTestId('view')).toHaveTextContent('home');

    rerender(
      <NavigationProvider workspaceSlug="orca" addressMode={addressMode}>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(window.location.pathname + window.location.hash).toBe(homeUrl);
    expect(window.history.state.orcaNav).toEqual({ entry: { view: 'home' }, index: 2 });

    window.history.replaceState(legacy, '', initialUrl);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: legacy })));
    expect(window.location.pathname + window.location.hash).toBe(homeUrl);
    expect(window.history.state.orcaNav).toEqual({ entry: { view: 'home' }, index: 2 });
  });

  it('changes the address when the workspace changes', () => {
    const { rerender } = renderIn('orca');
    click('Go to Settings');

    rerender(
      <NavigationProvider workspaceSlug="renamed">
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(pathname()).toBe('/renamed/settings');
  });

  it('keeps the page after # in the desktop app', () => {
    window.history.replaceState(null, '', '/index.html');
    renderIn('orca', { addressMode: 'hash' });

    click('Go to Project');

    expect(pathname()).toBe('/index.html');
    expect(window.location.hash).toBe('#/orca/projects/p1');
  });

  it('opens Home by default in the desktop app', () => {
    window.history.replaceState(null, '', '/index.html');
    renderIn('orca', { addressMode: 'hash' });

    expect(screen.getByTestId('view')).toHaveTextContent('home');
    expect(window.location.hash).toBe('#/orca/home');
  });

  it('opens the page named after # in the desktop app', () => {
    window.history.replaceState(null, '', '/index.html#/orca/settings/members');
    renderIn('orca', { addressMode: 'hash' });

    expect(screen.getByTestId('view')).toHaveTextContent('settings');
    expect(screen.getByTestId('tab')).toHaveTextContent('members');
  });
});

describe('Navigation history (back/forward)', () => {
  it('goes back and forward through the browser history', async () => {
    renderIn();
    click('Go to Project');
    click('Go to Task');

    click('Go Back');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('project'));
    expect(pathname()).toBe('/orca/projects/p1');

    click('Go Back');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('home'));
    expect(pathname()).toBe('/orca/home');

    click('Go Forward');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('project'));
    expect(screen.getByTestId('id')).toHaveTextContent('p1');
  });

  it("follows the browser's own back button", async () => {
    renderIn();
    click('Go to Project');

    act(() => window.history.back());

    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('home'));
  });

  it('moves between task tabs', async () => {
    renderIn();
    click('Go to Task');
    click('Go to Task Graph');

    click('Go Back');

    await waitFor(() => expect(screen.getByTestId('tab')).toHaveTextContent('none'));
    expect(pathname()).toBe('/orca/tasks/t1');
  });

  it('never goes back past the first page the app opened', () => {
    const back = vi.spyOn(window.history, 'back');
    renderIn();

    click('Go Back');

    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });

  it('drops the forward pages when a new page opens after going back', async () => {
    renderIn();
    click('Go to Project');
    click('Go to Task');
    click('Go Back');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('project'));

    click('Go to My Tasks');
    click('Go Forward');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByTestId('view')).toHaveTextContent('my-tasks');
  });

  it('goes back to the child after goToParent', async () => {
    renderIn();
    click('Go to Task');
    click('Go to Parent');
    expect(screen.getByTestId('view')).toHaveTextContent('project');

    click('Go Back');

    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('task'));
    expect(screen.getByTestId('id')).toHaveTextContent('t1');
  });

  it('switches workspace when going back to a page in another one', async () => {
    const onWorkspace = vi.fn();
    const { rerender } = renderIn('first', { onWorkspaceFromLocation: onWorkspace });
    click('Go to Project');
    // Switching workspace opens a page and changes the slug together.
    click('Go to My Tasks');
    rerender(
      <NavigationProvider workspaceSlug="second" onWorkspaceFromLocation={onWorkspace}>
        <TestNavigationConsumer />
      </NavigationProvider>,
    );
    expect(pathname()).toBe('/second/my-tasks');

    click('Go Back');

    await waitFor(() => expect(onWorkspace).toHaveBeenCalledWith('first'));
    expect(screen.getByTestId('view')).toHaveTextContent('project');
  });
});

describe('Navigation with links inside a page', () => {
  it('stays on the page when a link jumps to a spot in it', async () => {
    renderIn();
    click('Go to Project');
    click('Go to Task');

    act(() => {
      window.location.hash = '#user-content-fn-1';
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId('view')).toHaveTextContent('task');

    click('Go Back');
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(screen.getByTestId('view')).toHaveTextContent('task');
    click('Go Back');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('project'));
  });

  it('stays on the page in the desktop app and keeps its address', async () => {
    window.history.replaceState(null, '', '/index.html');
    renderIn('orca', { addressMode: 'hash' });
    click('Go to Project');
    click('Go to Task');

    act(() => {
      window.location.hash = '#user-content-fn-1';
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByTestId('view')).toHaveTextContent('task');
    expect(window.location.hash).toBe('#/orca/tasks/t1');
    click('Go Back');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByTestId('view')).toHaveTextContent('task');
    click('Go Back');
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('project'));
  });
});

describe('Navigation to a workspace the user cannot open', () => {
  it('opens the home page of the workspace the app opened instead', () => {
    window.history.replaceState(null, '', '/elsewhere/tasks/ELSEWHERE-3');
    const { rerender } = renderIn(null);

    rerender(
      <NavigationProvider workspaceSlug="orca">
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(pathname()).toBe('/orca/home');
    expect(screen.getByTestId('view')).toHaveTextContent('home');
  });

  it('opens the home page when back lands in a workspace that is gone', async () => {
    renderIn('orca', { onWorkspaceFromLocation: () => false });
    click('Go to Project');
    window.history.pushState(
      { orcaNav: { entry: { view: 'settings' }, index: 2 } },
      '',
      '/old-slug/settings',
    );
    click('Go to My Tasks');

    click('Go Back');

    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('home'));
    expect(pathname()).toBe('/orca/home');
  });
});

describe('useNameCurrentPage', () => {
  const names = { displayId: 'ORCA-9', taskName: 'Named' };
  function Namer() {
    useNameCurrentPage(names);
    return null;
  }

  it('adds the loaded names to the page without a history step', () => {
    window.history.replaceState(null, '', '/orca/tasks/t9');
    const length = window.history.length;
    render(
      <NavigationProvider workspaceSlug="orca">
        <Namer />
        <TestNavigationConsumer />
      </NavigationProvider>,
    );

    expect(screen.getByTestId('display-id')).toHaveTextContent('ORCA-9');
    expect(pathname()).toBe('/orca/tasks/ORCA-9');
    expect(window.history.length).toBe(length);
  });
});
