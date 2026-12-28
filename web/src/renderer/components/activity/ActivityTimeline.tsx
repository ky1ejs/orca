import { Trash, FilePlus } from 'lucide-react';
import { useId, useState } from 'react';
import { iconSize } from '../../tokens/icon-size.js';
import {
  AuditAction,
  AuditActorType,
  type CommentFieldsFragment,
  type TaskActivityQuery,
  type ActivityConnectionFragment,
} from '../../graphql/__generated__/generated.js';
import { Skeleton } from '../layout/Skeleton.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { STATUS_LABELS, PRIORITY_LABELS } from '../../utils/task-status.js';
import { linkifyTaskIds } from '../../utils/linkifyTaskIds.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { Button } from '../ui/Button.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { MessageAttachments } from '../attachments/MessageAttachments.js';

type ActivityEdge = ActivityConnectionFragment['edges'][number];
type ActivityNode = ActivityEdge['node'];
type PullRequest = NonNullable<TaskActivityQuery['task']>['pullRequests'][number];

const ENUM_DISPLAY: Record<string, string> = { ...STATUS_LABELS, ...PRIORITY_LABELS };

function displayEnum(value: string): string {
  return ENUM_DISPLAY[value] ?? value;
}

export function describeChange(change: {
  field: string;
  oldValue?: string | null;
  newValue?: string | null;
}): string | null {
  switch (change.field) {
    case 'status':
      return `changed status from ${displayEnum(change.oldValue ?? '')} to ${displayEnum(change.newValue ?? '')}`;
    case 'assignee':
      if (!change.oldValue && change.newValue) return `assigned to ${change.newValue}`;
      if (change.oldValue && !change.newValue) return `unassigned ${change.oldValue}`;
      return `reassigned from ${change.oldValue} to ${change.newValue}`;
    case 'priority':
      return `changed priority to ${displayEnum(change.newValue ?? '')}`;
    case 'title':
      return 'renamed task';
    case 'description':
      return 'updated description';
    case 'descriptionAppended':
      return 'added to the description';
    case 'metadata':
      // Logged as key=value; keys can't contain =.
      if (!change.newValue) return `removed metadata ${change.oldValue?.split('=')[0]}`;
      return `set metadata ${change.newValue.replace('=', ' to ')}`;
    case 'project':
      if (!change.oldValue && change.newValue) return `moved to ${change.newValue}`;
      if (change.oldValue && !change.newValue) return 'removed from project';
      return `moved from ${change.oldValue} to ${change.newValue}`;
    case 'labelsAdded':
      return `added label ${change.newValue}`;
    case 'labelsRemoved':
      return `removed label ${change.oldValue}`;
    case 'initiative':
      if (!change.oldValue && change.newValue) return `added to initiative ${change.newValue}`;
      if (change.oldValue && !change.newValue) return 'removed from initiative';
      return `moved from initiative ${change.oldValue} to ${change.newValue}`;
    case 'relationshipAdded':
      return `added relationship: ${change.newValue}`;
    case 'relationshipRemoved':
      return `removed relationship: ${change.oldValue}`;
    case 'parent':
      if (!change.oldValue && change.newValue) return `made a sub-task of ${change.newValue}`;
      if (change.oldValue && !change.newValue) return `removed from ${change.oldValue}`;
      return `moved from ${change.oldValue} to ${change.newValue}`;
    case 'subTaskAdded':
      return `added sub-task ${change.newValue}`;
    case 'subTaskRemoved':
      return `removed sub-task ${change.oldValue}`;
    case 'doneWhen':
      return 'updated Done when checks';
    case 'done':
      return change.newValue === 'true' ? 'marked this done' : 'reopened this';
    case 'defaultDirectory':
      return 'updated default directory';
    case 'name':
      return 'renamed';
    case 'assigneeId':
    case 'projectId':
    case 'initiativeId':
      return null;
    default:
      return `updated ${change.field}`;
  }
}

function describeEvent(event: ActivityNode): string {
  switch (event.action) {
    case AuditAction.Created:
      return 'created this';
    case AuditAction.Archived:
      return 'deleted this';
    case AuditAction.Updated: {
      const descriptions = event.changes.map(describeChange).filter((d): d is string => d !== null);
      if (descriptions.length === 0) return 'made changes';
      return descriptions.join(' and ');
    }
  }
}

function getActorName(event: ActivityNode): string {
  if (event.actorType === AuditActorType.System) return 'System';
  if (!event.actor) return 'Unknown';
  if ('name' in event.actor) return event.actor.name;
  if ('label' in event.actor) return event.actor.label;
  return 'Unknown';
}

function EventIcon({ action }: { action: AuditAction }) {
  switch (action) {
    case AuditAction.Created:
      return <FilePlus className={`${iconSize.xs} text-success`} />;
    case AuditAction.Archived:
      return <Trash className={`${iconSize.xs} text-error`} />;
    case AuditAction.Updated:
      return <div className="w-1.5 h-1.5 rounded-full bg-fg-faint" />;
  }
}

interface ActivityTimelineProps {
  edges: ActivityEdge[];
  comments?: readonly CommentFieldsFragment[];
  pullRequests?: readonly PullRequest[];
  hideMetadataChanges?: boolean;
  showHeading?: boolean;
  hasNextPage: boolean;
  loading: boolean;
  onLoadMore: () => void;
}

export function ActivityTimeline({
  edges,
  comments = [],
  pullRequests = [],
  hideMetadataChanges = false,
  showHeading = true,
  hasNextPage,
  loading,
  onLoadMore,
}: ActivityTimelineProps) {
  const visibleEdges = hideMetadataChanges
    ? edges.flatMap((edge) => {
        const originalChanges = edge.node.changes;
        if (originalChanges.length === 0) return [edge];
        const changes = originalChanges.filter((change) => change.field !== 'metadata');
        return changes.length > 0 ? [{ ...edge, node: { ...edge.node, changes } }] : [];
      })
    : edges;
  const hasHeadlinedAgentComments = comments.some(
    (comment) => comment.authorLabel && comment.headline,
  );
  const fallbackCommentId = hasHeadlinedAgentComments
    ? undefined
    : comments.find((comment) => comment.authorLabel && !comment.headline)?.id;
  const [showAllComments, setShowAllComments] = useState(false);
  const [expandedComments, setExpandedComments] = useState<Set<string>>(() => new Set());
  const commentDetailsPrefix = useId();
  const visibleComments = showAllComments
    ? comments
    : comments.filter(
        (comment) => !comment.authorLabel || comment.headline || comment.id === fallbackCommentId,
      );
  const hasAnyContent =
    visibleEdges.length > 0 || visibleComments.length > 0 || pullRequests.length > 0;

  return (
    <section>
      {showHeading && <SectionHeading title="Activity" />}
      {loading && !hasAnyContent ? (
        <div className="space-y-3">
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-56" />
        </div>
      ) : hasAnyContent ? (
        <div className="relative">
          <div className="absolute left-[7px] top-2 bottom-2 w-px bg-edge-subtle" aria-hidden />
          <ul className="space-y-2">
            {[
              ...visibleEdges.map((edge) => ({
                kind: 'audit' as const,
                id: edge.node.id,
                at: edge.node.createdAt,
                edge,
              })),
              ...visibleComments.map((comment) => ({
                kind: 'comment' as const,
                id: comment.id,
                at: comment.createdAt,
                comment,
              })),
              ...pullRequests.map((pullRequest) => ({
                kind: 'pull-request' as const,
                id: pullRequest.id,
                at: pullRequest.updatedAt,
                pullRequest,
              })),
            ]
              .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
              .map((entry) => (
                <li key={`${entry.kind}-${entry.id}`} className="flex items-start gap-3 relative">
                  <div className="mt-1.5 flex-shrink-0 flex items-center justify-center w-4 h-4 bg-surface rounded-full z-[1]">
                    {entry.kind === 'audit' ? (
                      <EventIcon action={entry.edge.node.action} />
                    ) : (
                      <div className="w-1.5 h-1.5 rounded-full bg-fg-muted" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 pb-1">
                    {entry.kind === 'audit' && (
                      <>
                        <p className="text-body-sm text-fg break-words">
                          <span
                            className={
                              entry.edge.node.actorType === AuditActorType.System
                                ? 'text-fg-muted'
                                : 'font-medium'
                            }
                          >
                            {getActorName(entry.edge.node)}
                          </span>{' '}
                          <span className="text-fg-muted">
                            {linkifyTaskIds(describeEvent(entry.edge.node))}
                          </span>
                        </p>
                        <p className="text-label-sm text-fg-faint">
                          {formatRelativeTime(entry.edge.node.createdAt)}
                        </p>
                      </>
                    )}
                    {entry.kind === 'pull-request' && (
                      <>
                        <p className="text-body-sm text-fg break-words">
                          <a
                            href={entry.pullRequest.url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium hover:underline"
                          >
                            Pull request #{entry.pullRequest.number}: {entry.pullRequest.title}
                          </a>{' '}
                          <span className="text-fg-muted">
                            · {entry.pullRequest.status.toLowerCase()}
                          </span>
                        </p>
                        <p className="text-label-sm text-fg-faint">
                          {formatRelativeTime(entry.pullRequest.updatedAt)}
                        </p>
                      </>
                    )}
                    {entry.kind === 'comment' &&
                      (() => {
                        const comment = entry.comment;
                        const isExpanded = expandedComments.has(comment.id);
                        const authorName =
                          comment.authorLabel ?? comment.author?.name ?? 'Deleted user';
                        const postingAccount =
                          comment.author?.name !== authorName ? comment.author?.name : undefined;
                        const details = (
                          <>
                            <div className="mt-1 wrap-break-word">
                              <MarkdownRenderer content={comment.body} />
                            </div>
                            {!!comment.attachments?.length && (
                              <MessageAttachments attachments={comment.attachments} />
                            )}
                          </>
                        );
                        if (comment.authorLabel && comment.headline) {
                          const detailsId = `${commentDetailsPrefix}-${comment.id}`;
                          return (
                            <>
                              <Button
                                variant="quiet"
                                size="sm"
                                className={`w-full grid-cols-[minmax(0,1fr)] justify-items-stretch! px-0! text-left ${isExpanded ? 'h-auto! min-h-8 py-1' : ''}`}
                                aria-label={`${authorName}: ${comment.headline}`}
                                aria-expanded={isExpanded}
                                aria-controls={detailsId}
                                onClick={() =>
                                  setExpandedComments((current) => {
                                    const next = new Set(current);
                                    if (next.has(comment.id)) next.delete(comment.id);
                                    else next.add(comment.id);
                                    return next;
                                  })
                                }
                              >
                                <span className="shrink-0 max-w-28 truncate font-medium">
                                  {authorName}
                                </span>
                                <span
                                  className={`min-w-0 flex-1 ${isExpanded ? 'wrap-break-word' : 'truncate'}`}
                                >
                                  {comment.headline}
                                </span>
                                <span className="shrink-0 text-label-sm text-fg-faint">
                                  {formatRelativeTime(comment.createdAt)}
                                </span>
                              </Button>
                              <div id={detailsId} hidden={!isExpanded}>
                                {isExpanded && (
                                  <>
                                    {postingAccount && (
                                      <p className="text-label-sm text-fg-muted">
                                        Posted by {postingAccount}
                                      </p>
                                    )}
                                    {details}
                                  </>
                                )}
                              </div>
                            </>
                          );
                        }
                        return (
                          <div>
                            <p className="text-body-sm text-fg break-words">
                              <span className="font-medium">{authorName}</span>{' '}
                              {postingAccount && (
                                <span className="text-fg-muted">via {postingAccount} · </span>
                              )}
                              <span className="text-fg-muted">
                                {formatRelativeTime(comment.createdAt)}
                              </span>
                            </p>
                            {comment.headline && (
                              <p className="text-body-sm font-medium mt-1">{comment.headline}</p>
                            )}
                            {details}
                          </div>
                        );
                      })()}
                  </div>
                </li>
              ))}
          </ul>
        </div>
      ) : !hasNextPage ? (
        <p className="text-fg-faint text-body-sm italic">No activity recorded yet</p>
      ) : null}
      {visibleComments.length < comments.length && (
        <Button
          variant="quiet"
          size="sm"
          className="mt-3 ml-7"
          onClick={() => setShowAllComments(true)}
        >
          Show all comments
        </Button>
      )}
      {hasNextPage && (
        <Button
          variant="quiet"
          size="sm"
          className="mt-3 ml-7"
          onClick={onLoadMore}
          busy={loading}
          busyLabel="Loading…"
        >
          Load more
        </Button>
      )}
    </section>
  );
}
