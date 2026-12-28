import { LinkedAttachmentPage } from './components/attachments/LinkedAttachmentPage.js';
import { attachmentIdFromPath } from './components/attachments/attachment-files.js';
import { useWindowFileDrops } from './components/attachments/AttachmentDrop.js';
import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { GraphQLProvider } from './graphql/provider.js';
import { NavigationProvider } from './navigation/context.js';
import { WorkspaceProvider, useWorkspace } from './workspace/context.js';
import { WorkspaceDataProvider } from './workspace/workspace-data-context.js';
import { PreferencesProvider } from './preferences/context.js';
import { AppShell } from './components/layout/AppShell.js';
import { LoginScreen } from './components/auth/LoginScreen.js';
import { RegisterScreen } from './components/auth/RegisterScreen.js';
import { setOnAuthError, clearAuthToken, getToken, invalidateToken } from './graphql/client.js';
import { ToastProvider } from './components/toast/ToastProvider.js';
import { useDaemonLifecycle } from './hooks/useDaemonLifecycle.js';
import { useTaskLinks } from './hooks/useTaskLinks.js';
import { SessionActivityProvider } from './hooks/useSessionActivity.js';
import { ProtocolUpdateDialog } from './components/toast/ProtocolUpdateDialog.js';

type AuthState = 'loading' | 'unauthenticated' | 'authenticated' | 'expired' | 'registering';

function App() {
  useWindowFileDrops();
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [clientKey, setClientKey] = useState(0);

  useEffect(() => {
    async function checkAuth() {
      setAuthState((await getToken()) ? 'authenticated' : 'unauthenticated');
    }
    checkAuth();
  }, []);

  useEffect(() => {
    setOnAuthError(() => {
      invalidateToken();
      setAuthState('expired');
    });
  }, []);

  const handleLogin = useCallback(() => {
    setClientKey((k) => k + 1);
    setAuthState('authenticated');
  }, []);

  const handleLogout = useCallback(async () => {
    await clearAuthToken();
    setClientKey((k) => k + 1);
    setAuthState('unauthenticated');
  }, []);

  if (authState === 'loading') {
    return (
      <div className="flex h-dvh items-center justify-center bg-surface text-fg-muted">
        <p className="text-body-sm">Loading...</p>
      </div>
    );
  }

  if (authState === 'registering') {
    return (
      <RegisterScreen onRegister={handleLogin} onBack={() => setAuthState('unauthenticated')} />
    );
  }

  if (authState === 'unauthenticated' || authState === 'expired') {
    return (
      <LoginScreen
        onLogin={handleLogin}
        onRegister={authState === 'unauthenticated' ? () => setAuthState('registering') : undefined}
        sessionExpired={authState === 'expired'}
      />
    );
  }

  const attachmentId = attachmentIdFromPath(window.location.pathname);
  if (attachmentId) return <LinkedAttachmentPage id={attachmentId} />;

  return (
    <GraphQLProvider key={clientKey}>
      <PreferencesProvider>
        <WorkspaceProvider>
          <WorkspaceDataProvider>
            <WorkspaceNavigationProvider>
              <SessionActivityProvider>
                <ToastProvider>
                  <AuthenticatedApp onLogout={handleLogout} />
                </ToastProvider>
              </SessionActivityProvider>
            </WorkspaceNavigationProvider>
          </WorkspaceDataProvider>
        </WorkspaceProvider>
      </PreferencesProvider>
    </GraphQLProvider>
  );
}

/** Navigation whose addresses start with the open workspace's slug. */
function WorkspaceNavigationProvider({ children }: { children: ReactNode }) {
  const { currentWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const openWorkspace = useCallback(
    (slug: string) => {
      if (!workspaces.some((w) => w.slug === slug)) return false;
      switchWorkspace(slug);
      return true;
    },
    [workspaces, switchWorkspace],
  );
  return (
    <NavigationProvider
      workspaceSlug={currentWorkspace?.slug ?? null}
      onWorkspaceFromLocation={openWorkspace}
    >
      {children}
    </NavigationProvider>
  );
}

function AuthenticatedApp({ onLogout }: { onLogout: () => void }) {
  const { protocolUpdate, confirmProtocolUpdate } = useDaemonLifecycle();
  useTaskLinks();
  return (
    <>
      <AppShell onLogout={onLogout} />
      {protocolUpdate.required && (
        <ProtocolUpdateDialog
          activeSessions={protocolUpdate.activeSessions}
          onConfirm={confirmProtocolUpdate}
        />
      )}
    </>
  );
}

export default App;
