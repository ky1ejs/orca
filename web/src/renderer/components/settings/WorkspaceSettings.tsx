import { useState, useCallback, type FormEvent } from 'react';
import { useWorkspace } from '../../workspace/context.js';
import { useUpdateWorkspace, useDeleteWorkspace } from '../../hooks/useGraphQL.js';
import { useNavigation, type SettingsTab } from '../../navigation/context.js';
import { MemberList } from '../members/MemberList.js';
import { TerminalSettings } from './TerminalSettings.js';
import { LabelManager } from '../labels/LabelManager.js';
import { AppearanceSettings } from './AppearanceSettings.js';
import { NotificationSettings } from './NotificationSettings.js';
import { IntegrationsSettings } from './IntegrationsSettings.js';
import { DaemonSettings } from './DaemonSettings.js';
import { ApiKeysSettings } from './ApiKeysSettings.js';
import { usePlatform } from '../../platform/usePlatform.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { CreateWorkspaceModal } from '../workspace/CreateWorkspaceModal.js';
import { ConfirmInPlace } from '../ui/ConfirmInPlace.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';

type Tab = SettingsTab;

/** Brings the selected tab into view when the tabs row is scrolled. */
function scrollIntoViewIfNeeded(el: HTMLElement | null) {
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function WorkspaceSettings() {
  const { currentWorkspace, workspaces, switchWorkspace } = useWorkspace();
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const { current, navigate } = useNavigation();
  const isDesktop = usePlatform().kind === 'electron';

  if (!currentWorkspace) return null;

  // API keys are managed by owners only; the API rejects anyone else too.
  // If the user stops being an owner (a role change, or a switch to another
  // workspace) while the tab is open, fall back to General.
  const isOwner = currentWorkspace.role === 'OWNER';

  // Terminal and daemon settings only exist in the desktop app.
  const tabs: { key: Tab; label: string }[] = [
    { key: 'general', label: 'General' },
    { key: 'members', label: 'Members' },
    { key: 'labels', label: 'Labels' },
    { key: 'integrations', label: 'Integrations' },
    ...(isOwner ? [{ key: 'apiKeys' as const, label: 'API Keys' }] : []),
    ...(isDesktop ? [{ key: 'terminal' as const, label: 'Terminal' }] : []),
    { key: 'appearance', label: 'Appearance' },
    { key: 'notifications', label: 'Notifications' },
    ...(isDesktop ? [{ key: 'daemon' as const, label: 'Daemon' }] : []),
  ];
  // The tab is part of the page's address, such as `/orca/settings/members`.
  const selectedTab: Tab = tabs.find((t) => t.key === current.tab)?.key ?? 'general';

  return (
    <div className="max-w-2xl mx-auto p-4 md:p-8">
      <h1 className="text-heading-md font-semibold text-fg mb-6">Workspace Settings</h1>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Field
          type="select"
          label="Workspace"
          value={currentWorkspace.slug}
          options={workspaces.map(({ slug, name }) => ({ value: slug, label: name }))}
          onChange={(slug) => switchWorkspace(slug)}
        />
        <Button size="lg" variant="secondary" onClick={() => setCreatingWorkspace(true)}>
          Create Workspace
        </Button>
      </div>
      {creatingWorkspace && <CreateWorkspaceModal onClose={() => setCreatingWorkspace(false)} />}

      {/* On a phone the tabs scroll sideways, edge to edge. */}
      <div className="flex gap-4 border-b border-edge mb-6 overflow-x-auto scrollbar-none -mx-4 px-4 md:mx-0 md:px-0">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => navigate({ view: 'settings', tab: item.key })}
            ref={selectedTab === item.key ? scrollIntoViewIfNeeded : undefined}
            className={`pb-2 touch:py-3 text-label-md transition-colors whitespace-nowrap ${
              selectedTab === item.key
                ? 'text-fg border-b-2 border-fg'
                : 'text-fg-muted hover:text-fg-muted'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {selectedTab === 'general' && (
        // Keyed by workspace so the fields start from the workspace that's open,
        // and start again when the user switches workspace.
        <GeneralSettings key={currentWorkspace.id} />
      )}

      {selectedTab === 'members' && <MemberList />}

      {selectedTab === 'labels' && <LabelManager />}

      {selectedTab === 'integrations' && <IntegrationsSettings key={currentWorkspace.id} />}

      {selectedTab === 'apiKeys' && (
        // Keyed by workspace so a switch drops all state, including a one-time key.
        <ApiKeysSettings key={currentWorkspace.id} />
      )}

      {selectedTab === 'terminal' && <TerminalSettings />}

      {selectedTab === 'appearance' && <AppearanceSettings />}

      {selectedTab === 'notifications' && <NotificationSettings />}

      {selectedTab === 'daemon' && <DaemonSettings />}
    </div>
  );
}

/** The workspace's name and slug, and deleting it. */
function GeneralSettings() {
  const { currentWorkspace, switchWorkspace } = useWorkspace();
  const { updateWorkspace, fetching: updating } = useUpdateWorkspace();
  const { deleteWorkspace } = useDeleteWorkspace();
  const { navigate } = useNavigation();
  const [name, setName] = useState(currentWorkspace?.name ?? '');
  const [slug, setSlug] = useState(currentWorkspace?.slug ?? '');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSave = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      setSuccess(false);

      const trimmedName = name.trim();
      if (!trimmedName) {
        setError('Name is required.');
        return;
      }
      const trimmedSlug = slug.trim().toLowerCase();
      if (!trimmedSlug) {
        setError('Slug is required.');
        return;
      }
      if (!currentWorkspace) return;

      const input: { name: string; slug?: string } = { name: trimmedName };
      const slugChanged = trimmedSlug !== currentWorkspace.slug;
      if (slugChanged) {
        input.slug = trimmedSlug;
      }

      const result = await updateWorkspace(currentWorkspace.id, input);
      if (result.error) {
        setError(graphQLErrorMessage(result.error));
        return;
      }
      if (slugChanged) {
        switchWorkspace(trimmedSlug);
      }
      setSuccess(true);
      setTimeout(() => setSuccess(false), 2000);
    },
    [name, slug, currentWorkspace, updateWorkspace, switchWorkspace],
  );

  const handleDelete = useCallback(async () => {
    if (!currentWorkspace) return;
    const result = await deleteWorkspace(currentWorkspace.id);
    if (result.error) {
      setError(graphQLErrorMessage(result.error));
      return;
    }
    navigate({ view: 'projects' });
  }, [currentWorkspace, deleteWorkspace, navigate]);

  return (
    <div>
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="block text-label-md text-fg-muted mb-1">Workspace Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded text-label-md text-fg placeholder-fg-faint focus:outline-none focus:border-edge-control"
          />
        </div>

        <div>
          <label className="block text-label-md text-fg-muted mb-1">Slug</label>
          <input
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            className="w-full px-3 py-2 bg-surface-inset border border-edge-control rounded text-label-md text-fg placeholder-fg-faint focus:outline-none focus:border-edge-control"
          />
          <p className="text-label-sm text-fg-faint mt-1">
            Lowercase letters, numbers, and hyphens. 3-64 characters. Changing this will update all
            task IDs.
          </p>
        </div>

        {error && <p className="text-body-sm text-error">{error}</p>}
        {success && <p className="text-body-sm text-success">Saved.</p>}

        <button
          type="submit"
          disabled={updating || !name.trim() || !slug.trim()}
          className="px-4 py-2 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded transition-colors disabled:opacity-50"
        >
          {updating ? 'Saving...' : 'Save'}
        </button>
      </form>

      <div className="mt-12 pt-6 border-t border-edge">
        <h3 className="text-label-md font-medium text-error mb-2">Danger Zone</h3>
        <ConfirmInPlace
          question="Delete this workspace? This can't be undone."
          onConfirm={handleDelete}
        >
          Delete Workspace
        </ConfirmInPlace>
      </div>
    </div>
  );
}
