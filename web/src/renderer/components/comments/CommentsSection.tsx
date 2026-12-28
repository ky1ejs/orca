import { createBatchUploader } from '../../graphql/uploads.js';
import { AttachmentPicker, useAttachmentPicker } from '../AttachmentPicker.js';
import { MessageAttachments } from '../attachments/MessageAttachments.js';
import {
  AttachmentDropHighlight,
  ComposerDropSlots,
  useAttachmentDrop,
} from '../attachments/AttachmentDrop.js';
import { useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import type { CommentFieldsFragment } from '../../graphql/__generated__/generated.js';
import {
  COMMENTS_SHOWN,
  useAddComment,
  useComments,
  type CommentSubject,
} from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { SectionHeading } from '../ui/SectionHeading.js';

/** Comments on a task, project or decision, with a box to add one. */
export function CommentsSection({ subject }: { subject: CommentSubject }) {
  const [uploadFiles] = useState(createBatchUploader);
  const { comments, fetching, error } = useComments(subject);
  const { addComment } = useAddComment();

  return (
    <CommentsSectionContent
      key={subject.kind + subject.id}
      comments={comments}
      loading={fetching && comments.length === 0}
      loadError={error ? graphQLErrorMessage(error) : null}
      onAdd={async (body, files) => {
        try {
          const ids = files?.length
            ? await uploadFiles(subject.kind.toUpperCase() + '_COMMENT', subject.id, files, body)
            : undefined;
          const result = await addComment(subject, body, ids);
          return result.error ? graphQLErrorMessage(result.error) : null;
        } catch {
          return 'Could not upload comment files. Try again.';
        }
      }}
    />
  );
}

export function CommentsSectionContent({
  comments,
  loading,
  loadError,
  onAdd,
}: {
  /** Newest first, as the server returns them. */
  comments: readonly CommentFieldsFragment[];
  loading: boolean;
  loadError: string | null;
  /** Resolves to the server's error message, or null when the comment was added. */
  onAdd: (body: string, files?: File[]) => Promise<string | null>;
}) {
  const picker = useAttachmentPicker();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dropTarget = useRef<HTMLDivElement>(null);
  const drag = useAttachmentDrop(dropTarget, picker.select, busy);
  const body = draft.trim();
  // Read top to bottom, oldest first, with the box at the end.
  const ordered = [...comments].reverse();

  const submit = async () => {
    setBusy(true);
    setError(null);
    const message = picker.files.length ? await onAdd(body, picker.files) : await onAdd(body);
    setBusy(false);
    setError(message);
    if (message === null) {
      setDraft('');
      picker.clear();
    }
  };

  return (
    <section data-testid="comments">
      <SectionHeading title="Comments" count={comments.length} />
      {loadError && (
        <p className="text-error text-body-sm mb-3" role="alert">
          Couldn't load comments: {loadError}
        </p>
      )}
      {loading && <p className="text-fg-faint text-body-sm mb-3">Loading comments…</p>}
      {comments.length >= COMMENTS_SHOWN && (
        <p className="text-fg-faint text-body-sm mb-3">
          Showing the newest {COMMENTS_SHOWN} comments.
        </p>
      )}
      {ordered.length > 0 && (
        <ol className="space-y-4 mb-4">
          {ordered.map((comment) => (
            <li key={comment.id}>
              <div className="text-body-sm mb-1">
                <CommentAuthor comment={comment} />
                <span className="text-fg-faint"> · {formatRelativeTime(comment.createdAt)}</span>
              </div>
              <MarkdownRenderer content={comment.body} />
              {!!comment.attachments?.length && (
                <MessageAttachments attachments={comment.attachments} />
              )}
            </li>
          ))}
        </ol>
      )}
      <div ref={dropTarget} data-file-composer>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="New comment"
          placeholder="Add a comment"
          rows={3}
          className="w-full px-3 py-2 bg-surface-raised border border-edge-control rounded-md text-fg placeholder-fg-faint text-body-sm focus:outline-none focus:border-edge resize-y"
        />
        <ComposerDropSlots drag={drag} />
        <AttachmentPicker picker={picker} disabled={busy} />
        <AttachmentDropHighlight target={dropTarget} drag={drag} name="your comment" />
      </div>
      {error && (
        <p className="text-error text-body-sm mt-2" role="alert">
          {error}
        </p>
      )}
      <div className="mt-2">
        <button
          type="button"
          disabled={body === '' || busy}
          onClick={() => void submit()}
          className="px-3 py-1.5 bg-accent hover:bg-accent-hover text-on-accent text-label-md rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
        >
          {busy && <LoaderCircle className={`${iconSize.xs} animate-spin`} />}
          Comment
        </button>
      </div>
    </section>
  );
}

/** An agent's label leads when it set one, with the account it posted through after it. */
function CommentAuthor({ comment }: { comment: CommentFieldsFragment }) {
  const name = comment.author?.name;
  const label = comment.authorLabel;
  if (label && name && label !== name) {
    return (
      <>
        <span className="text-fg font-medium">{label}</span>
        <span className="text-fg-faint"> via {name}</span>
      </>
    );
  }
  return <span className="text-fg font-medium">{label ?? name ?? 'Deleted user'}</span>;
}
