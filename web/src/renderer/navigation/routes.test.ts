import { describe, expect, it } from 'vitest';
import { HOME, fromPath, isSamePage, toPath, type NavigationState } from './routes.js';

describe('toPath and fromPath', () => {
  const pages: [NavigationState, string][] = [
    [HOME, '/orca/home'],
    [{ view: 'initiatives' }, '/orca/initiatives'],
    [{ view: 'initiative', id: 'i1' }, '/orca/initiatives/i1'],
    [{ view: 'projects' }, '/orca/projects'],
    [{ view: 'project', id: 'p1' }, '/orca/projects/p1'],
    [{ view: 'task', displayId: 'ORCA-42' }, '/orca/tasks/ORCA-42'],
    [{ view: 'task', displayId: 'ORCA-42', tab: 'graph' }, '/orca/tasks/ORCA-42/graph'],
    [{ view: 'task', id: 'cmabc123' }, '/orca/tasks/cmabc123'],
    [{ view: 'my-tasks' }, '/orca/my-tasks'],
    [{ view: 'decisions' }, '/orca/decisions'],
    [{ view: 'decision', displayId: 'ORCA-D3' }, '/orca/decisions/ORCA-D3'],
    [{ view: 'decision', id: 'cmdec1' }, '/orca/decisions/cmdec1'],
    [{ view: 'worktrees' }, '/orca/worktrees'],
    [{ view: 'settings' }, '/orca/settings'],
    [{ view: 'settings', tab: 'apiKeys' }, '/orca/settings/apiKeys'],
  ];

  it.each(pages)('gives %o the address %s and reads it back', (entry, path) => {
    expect(toPath('orca', entry)).toBe(path);
    expect(fromPath(path)).toEqual({ workspaceSlug: 'orca', entry });
  });

  it('names a task by its display ID when it has one', () => {
    expect(toPath('orca', { view: 'task', id: 'cmabc123', displayId: 'ORCA-7' })).toBe(
      '/orca/tasks/ORCA-7',
    );
  });

  it('leaves the first tab out of the address', () => {
    expect(toPath('orca', { view: 'task', displayId: 'ORCA-7', tab: 'details' })).toBe(
      '/orca/tasks/ORCA-7',
    );
    expect(toPath('orca', { view: 'settings', tab: 'general' })).toBe('/orca/settings');
    expect(fromPath('/orca/tasks/ORCA-7/details').entry).toEqual({
      view: 'task',
      displayId: 'ORCA-7',
    });
  });

  it('upper-cases a display ID typed in lower case', () => {
    expect(fromPath('/orca/tasks/orca-7').entry).toEqual({ view: 'task', displayId: 'ORCA-7' });
    expect(fromPath('/orca/decisions/orca-d3').entry).toEqual({
      view: 'decision',
      displayId: 'ORCA-D3',
    });
  });

  it("opens another workspace's decision by its display ID", () => {
    expect(fromPath('/orca/decisions/PILLAR-D1')).toEqual({
      workspaceSlug: 'orca',
      entry: { view: 'decision', displayId: 'PILLAR-D1' },
    });
  });

  // The backend builds these addresses for notification emails
  // (backend/src/notifications/notification-email.ts); keep them working.
  it('opens the pages notification emails link to', () => {
    expect(fromPath('/pillar/decisions/PILLAR-D3')).toEqual({
      workspaceSlug: 'pillar',
      entry: { view: 'decision', displayId: 'PILLAR-D3' },
    });
    expect(fromPath('/pillar/tasks/PILLAR-2')).toEqual({
      workspaceSlug: 'pillar',
      entry: { view: 'task', displayId: 'PILLAR-2' },
    });
  });

  it('reads a trailing slash as the same page', () => {
    expect(fromPath('/orca/projects/')).toEqual({
      workspaceSlug: 'orca',
      entry: { view: 'projects' },
    });
  });

  it('opens the workspace home for an address it does not know', () => {
    expect(fromPath('/orca')).toEqual({ workspaceSlug: 'orca', entry: HOME });
    expect(fromPath('/orca/home')).toEqual({ workspaceSlug: 'orca', entry: HOME });
    expect(fromPath('/orca/initiatives')).toEqual({
      workspaceSlug: 'orca',
      entry: { view: 'initiatives' },
    });
    expect(fromPath('/orca/nowhere')).toEqual({ workspaceSlug: 'orca', entry: HOME });
    expect(fromPath('/orca/tasks/ORCA-7/history')).toEqual({ workspaceSlug: 'orca', entry: HOME });
    expect(fromPath('/orca/projects/p1/extra')).toEqual({ workspaceSlug: 'orca', entry: HOME });
    expect(fromPath('/orca/decisions/ORCA-D3/graph')).toEqual({
      workspaceSlug: 'orca',
      entry: HOME,
    });
    expect(fromPath('/orca/%E0%A4%A')).toEqual({ workspaceSlug: null, entry: HOME });
  });

  it('opens general settings for a settings tab it does not know', () => {
    expect(fromPath('/orca/settings/billing').entry).toEqual({ view: 'settings' });
  });

  it('reads / as no workspace', () => {
    expect(fromPath('/')).toEqual({ workspaceSlug: null, entry: HOME });
  });

  it('escapes IDs so they stay one part of the address', () => {
    const path = toPath('orca', { view: 'project', id: 'a/b' });
    expect(path).toBe('/orca/projects/a%2Fb');
    expect(fromPath(path).entry).toEqual({ view: 'project', id: 'a/b' });
  });
});

describe('isSamePage', () => {
  it('matches a task by ID or display ID', () => {
    expect(isSamePage({ view: 'task', id: 't1' }, { view: 'task', id: 't1', taskName: 'x' })).toBe(
      true,
    );
    expect(
      isSamePage({ view: 'task', displayId: 'ORCA-1' }, { view: 'task', displayId: 'ORCA-1' }),
    ).toBe(true);
    expect(isSamePage({ view: 'task', id: 't1' }, { view: 'task', id: 't2' })).toBe(false);
  });

  it('matches a decision by ID or display ID', () => {
    expect(isSamePage({ view: 'decision', id: 'd1' }, { view: 'decision', id: 'd1' })).toBe(true);
    expect(
      isSamePage(
        { view: 'decision', displayId: 'ORCA-D1' },
        { view: 'decision', displayId: 'ORCA-D1' },
      ),
    ).toBe(true);
    expect(
      isSamePage(
        { view: 'decision', displayId: 'ORCA-D1' },
        { view: 'decision', displayId: 'ORCA-D2' },
      ),
    ).toBe(false);
  });

  it('treats another tab as another page', () => {
    expect(isSamePage({ view: 'task', id: 't1' }, { view: 'task', id: 't1', tab: 'graph' })).toBe(
      false,
    );
    expect(isSamePage({ view: 'task', id: 't1' }, { view: 'task', id: 't1', tab: 'details' })).toBe(
      true,
    );
  });
});
