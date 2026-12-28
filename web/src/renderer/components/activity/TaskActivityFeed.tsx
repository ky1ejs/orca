import { useState, useCallback } from 'react';
import { LoaderCircle } from 'lucide-react';
import { createBatchUploader } from '../../graphql/uploads.js';
import {
  COMMENTS_SHOWN,
  useTaskActivity,
  useComments,
  useAddComment,
} from '../../hooks/useGraphQL.js';
import { useActivityEdges } from '../../hooks/useActivityEdges.js';
import { ActivityTimeline } from './ActivityTimeline.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { iconSize } from '../../tokens/icon-size.js';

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
  const picker = useAttachmentPicker();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const activity = data?.task?.activity;

  const onAdvanceCursor = useCallback((cursor: string) => setAfterCursor(cursor), []);
  const { displayEdges, hasNextPage, handleLoadMore, reset } = useActivityEdges(
    activity,
    onAdvanceCursor,
  );

  const submit = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setCommentError(null);
    try {
      const uploadIds = picker.files.length
        ? await uploadFiles('TASK_COMMENT', taskId, picker.files, body)
        : undefined;
      const result = await addComment({ kind: 'task', id: taskId }, body, uploadIds);
      if (result.error) {
        setCommentError(graphQLErrorMessage(result.error));
      } else {
        setDraft('');
        picker.clear();
      }
    } catch {
      setCommentError('Could not upload comment files. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <p className="text-error text-body-sm" role="alert">
          Failed to load activity.{' '}
          <button
            onClick={() => {
              reset();
              setAfterCursor(null);
              refetch({ requestPolicy: 'network-only' });
            }}
            className="underline hover:no-underline"
          >
            Retry
          </button>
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
          <button
            type="button"
            disabled={!draft.trim() || busy}
            onClick={() => void submit()}
            className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
          >
            {busy && <LoaderCircle className={`${iconSize.xs} animate-spin`} />}
            Comment
          </button>
        </div>
      </div>
      {comments.length >= COMMENTS_SHOWN && (
        <p className="text-fg-faint text-body-sm">
          Showing the newest {COMMENTS_SHOWN} comments.
        </p>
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
