import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { NavigationProvider, useNavigation } from '../../src/renderer/navigation/context.js';
import { Breadcrumbs } from '../../src/renderer/components/layout/Breadcrumbs.js';

/**
 * The app's navigation and breadcrumbs, with buttons standing in for the
 * pages' own links. Served at app addresses such as /orca/projects/p1 (path
 * mode, as on the web) and at /e2e/navigation/#/orca/... (hash mode, as in
 * the desktop app).
 */
const addressMode = window.location.pathname.startsWith('/e2e/') ? 'hash' : 'path';

function Page() {
  const { current, navigate, goBack, goForward } = useNavigation();
  return (
    <div className="p-6 space-y-4">
      <Breadcrumbs />
      <p data-testid="page">
        {current.view} {current.id ?? current.displayId ?? ''} {current.tab ?? ''}
      </p>
      <div className="flex gap-2">
        <button onClick={() => navigate({ view: 'project', id: 'p1', projectName: 'Web app' })}>
          Open project
        </button>
        <button
          onClick={() =>
            navigate({
              view: 'task',
              id: 't1',
              displayId: 'ORCA-1',
              taskName: 'Make links work',
              projectId: 'p1',
              projectName: 'Web app',
            })
          }
        >
          Open task
        </button>
        <button onClick={() => navigate({ ...current, tab: 'graph' })}>Open graph tab</button>
        <button onClick={() => navigate({ view: 'settings', tab: 'members' })}>Open members</button>
        <button onClick={goBack}>Back</button>
        <button onClick={goForward}>Forward</button>
      </div>
      {/* What a footnote in a task description renders. */}
      <a href="#user-content-fn-1">See note 1</a>
      <p id="user-content-fn-1" style={{ marginTop: 1500 }}>
        Note 1
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <NavigationProvider workspaceSlug="orca" addressMode={addressMode}>
    <Page />
  </NavigationProvider>,
);
