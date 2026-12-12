import { useNotificationSettings, useUpdateNotificationSettings } from '../../hooks/useGraphQL.js';
import { ToggleRow } from './ToggleRow.js';

/** Settings that belong to the signed-in user, in every workspace. */
export function NotificationSettings() {
  const { data, fetching, error } = useNotificationSettings();
  const { updateNotificationSettings, error: updateError } = useUpdateNotificationSettings();

  if (fetching && !data) return <p className="text-body-sm text-fg-muted">Loading…</p>;
  if (error || !data) {
    return <p className="text-body-sm text-error">Couldn't load your notification settings.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="bg-surface-inset border border-edge-subtle rounded-lg">
        <ToggleRow
          label="Email me when a task or decision waits on me"
          description={`Sent to ${data.me.email} when someone else, or an agent signed in as you, assigns you a task or puts a decision to you. Ones a few minutes apart come in one email.`}
          checked={data.notificationSettings.notifyByEmail}
          onChange={updateNotificationSettings}
        />
      </div>
      {!data.notificationSettings.emailAvailable && (
        <p className="text-label-sm text-fg-muted">
          This Orca server isn't set up to send email yet, so none will arrive until it is.
        </p>
      )}
      {updateError && <p className="text-body-sm text-error">Couldn't save that change.</p>}
    </div>
  );
}
