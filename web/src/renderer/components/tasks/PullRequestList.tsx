import { useState, memo } from 'react';
import { ExternalLink, GitBranch, Plus, X } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { ReviewStatus, type TaskQuery } from '../../graphql/__generated__/generated.js';
import { CIStatusBadge } from './CIStatusBadge.js';
import { PullRequestBadge } from './PullRequestBadge.js';
import { PullRequestIcon } from './PullRequestIcon.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { IconButton } from '../ui/IconButton.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { useUnlinkPullRequest } from '../../hooks/useGraphQL.js';
import { useLinkPrForm } from '../../hooks/useLinkPrForm.js';

type PullRequestItem = NonNullable<TaskQuery['task']>['pullRequests'][number];

const REVIEW_LABELS: Record<ReviewStatus, string> = {
  [ReviewStatus.None]: 'Awaiting review',
  [ReviewStatus.Approved]: 'Approved',
  [ReviewStatus.ChangesRequested]: 'Changes requested',
  [ReviewStatus.Commented]: 'Commented',
};

interface PullRequestListProps {
  pullRequests: PullRequestItem[];
  taskId: string;
  onMutate?: () => void;
}

export const PullRequestList = memo(function PullRequestList({
  pullRequests,
  taskId,
  onMutate,
}: PullRequestListProps) {
  const { showForm, setShowForm, url, setUrl, linkError, linking, handleCancel, handleLink } =
    useLinkPrForm({ taskId, onSuccess: onMutate });
  const { unlinkPullRequest, fetching: unlinking } = useUnlinkPullRequest();
  const [unlinkError, setUnlinkError] = useState<string | null>(null);

  const handleUnlink = async (id: string) => {
    setUnlinkError(null);
    const result = await unlinkPullRequest(id);
    if (result.error) {
      setUnlinkError(result.error.graphQLErrors[0]?.message ?? result.error.message);
      return;
    }
    onMutate?.();
  };

  return (
    <section className="order-2 min-w-0">
      <SectionHeading
        title="Pull Requests"
        count={pullRequests.length}
        action={
          !showForm && (
            <Button size="sm" variant="quiet" icon={<Plus />} onClick={() => setShowForm(true)}>
              Link PR
            </Button>
          )
        }
      />
      {pullRequests.length ? (
        <ul className="space-y-2">
          {pullRequests.map((pr) => (
            <li key={pr.id} className="rounded-md border border-edge-subtle bg-surface-raised p-3">
              <div className="flex items-center gap-2">
                <PullRequestIcon status={pr.status} className={`${iconSize.sm} shrink-0`} />
                <span className="font-mono text-code text-fg-muted">#{pr.number}</span>
                <PullRequestBadge status={pr.status} draft={pr.draft} />
                <IconButton
                  onClick={() => void handleUnlink(pr.id)}
                  disabled={unlinking}
                  className="ml-auto -my-1"
                  icon={<X />}
                  label="Unlink pull request"
                />
              </div>
              <a
                href={pr.url}
                target="_blank"
                rel="noopener noreferrer"
                className="focus-ring mt-1 block rounded-sm text-body-sm font-medium text-fg [overflow-wrap:anywhere] hover:text-accent"
              >
                {pr.title}
                <ExternalLink
                  aria-hidden="true"
                  className={`${iconSize.xs} ml-1.5 inline text-fg-muted`}
                />
              </a>
              <div className="mt-2 space-y-1 font-mono text-code text-fg-muted [overflow-wrap:anywhere]">
                <p>{pr.repository}</p>
                <p>
                  <GitBranch aria-hidden="true" className={`${iconSize.xs} mr-1.5 inline`} />
                  {pr.headBranch}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-fg-muted">
                <span>Review: {REVIEW_LABELS[pr.reviewStatus]}</span>
                <span className="inline-flex items-center gap-1">
                  CI: {pr.checkStatus ? <CIStatusBadge status={pr.checkStatus} /> : 'No checks'}
                </span>
                {pr.author && <span className="[overflow-wrap:anywhere]">{pr.author}</span>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        !showForm && <p className="text-body-sm text-fg-muted">No pull requests.</p>
      )}
      {showForm && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim() && !linking) void handleLink();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') handleCancel();
          }}
        >
          <Field
            label="Pull request URL"
            value={url}
            onChange={setUrl}
            placeholder="https://github.com/owner/repo/pull/123"
            inputProps={{ autoFocus: true }}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              busy={linking}
              busyLabel="Linking…"
              disabled={!url.trim()}
            >
              Link
            </Button>
            <Button size="sm" variant="quiet" onClick={handleCancel}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {(linkError || unlinkError) && (
        <p role="alert" className="mt-2 text-label-sm text-error">
          {linkError ?? unlinkError}
        </p>
      )}
    </section>
  );
});
