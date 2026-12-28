import { useState, useCallback } from 'react';
import { createBatchUploader } from '../../graphql/uploads.js';
import {
  COMMENTS_SHOWN,
  useTaskActivity,
  useComments,
  useAddComment,
} from '../../hooks/useGraphQL.js';
import { useActivityEdges } from '../../hooks/useActivityEdges.js';
import { ActivityTimeline } from './ActivityTimeline.js';
import { AttachmentPicker } from '../AttachmentPicker.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { Button } from '../ui/Button.js';
import { useCommentComposer } from '../comments/useCommentComposer.js';

interface TaskActivityFeedProps {
  taskId: string;
}

export function TaskActivityFeed({ taskId }: TaskActivityFeedProps) {
  const [afterCursor, setAfterCursor] = useState<string | null>(null);
  const { data, fetching, error, refetch } = useTaskActivity(taskId, 20, afterCursor);
  const {
    comments,
    fetching: commentsFetching,
    error: commentsError,
  } = useComments({
    kind: 'task',
    id: taskId,
  });
  const { addComment } = useAddComment();
  const [uploadFiles] = useState(createBatchUploader);
  const {
    body,
    busy,
    draft,
    error: commentError,
    picker,
    setDraft,
    submit,
  } = useCommentComposer(async (body, files) => {
    const uploadIds = files?.length
      ? await uploadFiles('TASK_COMMENT', taskId, files, body)
      : undefined;
    const result = await addComment({ kind: 'task', id: taskId }, body, uploadIds);
    return result.error ? graphQLErrorMessage(result.error) : null;
  });
  const activity = data?.task?.activity;

  const onAdvanceCursor = useCallback((cursor: string) => setAfterCursor(cursor), []);
  const { displayEdges, hasNextPage, handleLoadMore, reset } = useActivityEdges(
    activity,
    onAdvanceCursor,
  );

  return (
    <div className="space-y-4">
      <div>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label="New comment"
          placeholder="Add a comment"
          rows={3}
          className="w-full px-3 py-2 bg-surface-raised border border-edge-control rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge resize-y"
        />
        <AttachmentPicker picker={picker} disabled={busy} />
        {commentError && (
          <p className="text-error text-body-sm mt-2" role="alert">
            {commentError}
          </p>
        )}
        <div className="mt-2">
          <Button
            size="sm"
            busy={busy}
            busyLabel="Posting…"
            disabled={!body}
            onClick={() => void submit()}
          >
            Comment
          </Button>
        </div>
      </div>
      {comments.length >= COMMENTS_SHOWN && (
        <p className="text-fg-faint text-body-sm">Showing the newest {COMMENTS_SHOWN} comments.</p>
      )}
      {error && (
        <p className="text-error text-body-sm" role="alert">
          Failed to load activity.{' '}
          <Button
            variant="quiet"
            size="sm"
            onClick={() => {
              reset();
              setAfterCursor(null);
              refetch({ requestPolicy: 'network-only' });
            }}
          >
            Retry
          </Button>
        </p>
      )}
      {commentsError && (
        <p className="text-error text-body-sm" role="alert">
          Couldn't load comments: {graphQLErrorMessage(commentsError)}
        </p>
      )}
      {commentsFetching && comments.length === 0 && (
        <p className="text-fg-faint text-body-sm">Loading comments…</p>
      )}
      <ActivityTimeline
        showHeading={false}
        edges={displayEdges}
        comments={comments}
        pullRequests={data?.task?.pullRequests ?? []}
        hideMetadataChanges
        hasNextPage={hasNextPage}
        loading={fetching || commentsFetching}
        onLoadMore={handleLoadMore}
      />
    </div>
  );
}
