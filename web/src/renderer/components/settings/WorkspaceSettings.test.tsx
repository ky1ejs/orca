// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

let currentWorkspace = { id: 'ws1', name: 'Cut', slug: 'cut', role: 'OWNER' };

vi.mock('../../workspace/context.js', () => ({
  useWorkspace: () => ({
    currentWorkspace,
    workspaces: [currentWorkspace],
    switchWorkspace: vi.fn(),
  }),
}));
const { removeGitHubInstallation } = vi.hoisted(() => ({
  removeGitHubInstallation: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../hooks/useGraphQL.js', () => ({
  useUpdateWorkspace: () => ({ updateWorkspace: vi.fn(), fetching: false }),
  useDeleteWorkspace: () => ({ deleteWorkspace: vi.fn(), fetching: false }),
  useWorkspaceIntegrations: () => ({
    data: {
      workspace: {
        ...currentWorkspace,
        githubInstallation: { accountLogin: currentWorkspace.slug, repositories: [] },
        settings: {},
      },
    },
  }),
  useGitHubAppInstallUrl: () => ({}),
  useGitHubOAuthUrl: () => ({}),
  useCompleteGitHubInstallation: () => ({}),
  useRemoveGitHubInstallation: () => ({ removeGitHubInstallation }),
  useUpdateObservedRepositories: () => ({}),
  useUpdateWorkspaceSettings: () => ({}),
}));
vi.mock('../members/MemberList.js', () => ({ MemberList: () => null }));
vi.mock('../labels/LabelManager.js', () => ({ LabelManager: () => null }));
vi.mock('./TerminalSettings.js', () => ({ TerminalSettings: () => null }));
vi.mock('./AppearanceSettings.js', () => ({ AppearanceSettings: () => null }));
vi.mock('./DaemonSettings.js', () => ({ DaemonSettings: () => null }));
vi.mock('./ApiKeysSettings.js', () => ({
  ApiKeysSettings: () => <div data-testid="api-keys-panel" />,
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  currentWorkspace = { id: 'ws1', name: 'Cut', slug: 'cut', role: 'OWNER' };
});

async function importAndRender() {
  const { WorkspaceSettings } = await import('./WorkspaceSettings.js');
  const { NavigationProvider } = await import('../../navigation/context.js');
  return render(<WorkspaceSettings />, { wrapper: NavigationProvider });
}

describe('WorkspaceSettings API Keys tab', () => {
  it('is shown to owners', async () => {
    await importAndRender();
    fireEvent.click(screen.getByRole('button', { name: 'API Keys' }));
    expect(screen.getByTestId('api-keys-panel')).toBeInTheDocument();
  });

  it('is hidden from members who are not owners', async () => {
    currentWorkspace = { ...currentWorkspace, role: 'MEMBER' };
    await importAndRender();
    expect(screen.queryByRole('button', { name: 'API Keys' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('api-keys-panel')).not.toBeInTheDocument();
  });

  it('falls back to General when the user stops being an owner', async () => {
    const { rerender } = await importAndRender();
    fireEvent.click(screen.getByRole('button', { name: 'API Keys' }));
    expect(screen.getByTestId('api-keys-panel')).toBeInTheDocument();

    currentWorkspace = { id: 'ws2', name: 'Other', slug: 'other', role: 'MEMBER' };
    const { WorkspaceSettings } = await import('./WorkspaceSettings.js');
    rerender(<WorkspaceSettings />);

    expect(screen.queryByTestId('api-keys-panel')).not.toBeInTheDocument();
    expect(screen.getByText('Workspace Name')).toBeInTheDocument();
  });
});

describe('WorkspaceSettings address', () => {
  it('opens the tab the address names', async () => {
    window.history.replaceState(null, '', '/cut/settings/apiKeys');
    await importAndRender();
    expect(screen.getByTestId('api-keys-panel')).toBeInTheDocument();
  });

  it('puts the chosen tab in the address', async () => {
    window.history.replaceState(null, '', '/cut/settings');
    await importAndRender();
    fireEvent.click(screen.getByRole('button', { name: 'API Keys' }));
    expect(window.location.pathname).toBe('/cut/settings/apiKeys');
  });
});

it('requires a new GitHub disconnect confirmation after switching workspaces', async () => {
  window.history.replaceState(null, '', '/cut/settings/integrations');
  const { rerender } = await importAndRender();
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();

  currentWorkspace = { id: 'ws2', name: 'Other', slug: 'other', role: 'OWNER' };
  const { WorkspaceSettings } = await import('./WorkspaceSettings.js');
  rerender(<WorkspaceSettings />);
  expect(screen.getByText('other')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  expect(removeGitHubInstallation).not.toHaveBeenCalled();
});
