// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { TaskActivityFeed } from './TaskActivityFeed.js';

const mocks = vi.hoisted(() => ({
  uploadFiles: vi.fn(),
  useTaskActivity: vi.fn(),
  useComments: vi.fn(),
  useAddComment: vi.fn(),
  addComment: vi.fn(),
}));

vi.mock('../../graphql/uploads.js', () => ({
  createBatchUploader: () => mocks.uploadFiles,
}));

vi.mock('../../hooks/useGraphQL.js', () => ({
  COMMENTS_SHOWN: 200,
  useTaskActivity: mocks.useTaskActivity,
  useComments: mocks.useComments,
  useAddComment: mocks.useAddComment,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  mocks.useTaskActivity.mockReturnValue({
    data: {
      task: {
        id: 'task1',
        activity: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
        pullRequests: [],
      },
    },
    fetching: false,
    error: null,
    refetch: vi.fn(),
  });
  mocks.useComments.mockReturnValue({ comments: [], fetching: false, error: null });
  mocks.useAddComment.mockReturnValue({ addComment: mocks.addComment });
  render(<TaskActivityFeed taskId="task1" />);
}

describe('TaskActivityFeed', () => {
  it('puts the comment box before the unified activity list', () => {
    setup();
    const commentBox = screen.getByLabelText('New comment');
    const emptyMessage = screen.getByText('No activity recorded yet');
    expect(
      commentBox.compareDocumentPosition(emptyMessage) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps the draft and reports a failed comment', async () => {
    mocks.addComment.mockResolvedValue({
      error: { graphQLErrors: [{ message: 'Comment rejected' }], message: 'Comment rejected' },
    });
    setup();
    const input = screen.getByLabelText('New comment');
    await userEvent.type(input, 'Keep this draft');
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Comment rejected');
    expect(input).toHaveValue('Keep this draft');
  });

  it('disables submission and exposes the busy label while posting', async () => {
    const response = Promise.withResolvers<object>();
    mocks.addComment.mockReturnValueOnce(response.promise);
    setup();
    const input = screen.getByRole('textbox', { name: 'New comment' });
    await userEvent.type(input, 'Post once');
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
    const posting = screen.getByRole('button', { name: 'Posting…' });
    expect(posting).toBeDisabled();
    expect(posting).toHaveAttribute('aria-busy', 'true');
    response.resolve({});
    expect(await screen.findByRole('button', { name: 'Comment' })).toBeDisabled();
    expect(input).toHaveValue('');
  });

  it('uploads comment attachments for the current task and clears them on success', async () => {
    const file = new File(['image'], 'screen.png', { type: 'image/png' });
    mocks.uploadFiles.mockResolvedValueOnce(['upload-1']);
    mocks.addComment.mockResolvedValueOnce({});
    setup();
    await userEvent.type(screen.getByLabelText('New comment'), 'See screenshot');
    await userEvent.upload(screen.getByLabelText('Attach files'), file);
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(mocks.uploadFiles).toHaveBeenCalledWith(
      'TASK_COMMENT',
      'task1',
      [file],
      'See screenshot',
    );
    expect(mocks.addComment).toHaveBeenCalledWith({ kind: 'task', id: 'task1' }, 'See screenshot', [
      'upload-1',
    ]);
    expect(screen.queryByRole('button', { name: 'Remove screen.png' })).toBeNull();
    expect(screen.getByLabelText('New comment')).toHaveValue('');
  });

  it('keeps the draft and selected files when attachment upload fails', async () => {
    mocks.uploadFiles.mockRejectedValueOnce(new Error('Network unavailable'));
    setup();
    await userEvent.type(screen.getByLabelText('New comment'), 'Keep with attachment');
    await userEvent.upload(
      screen.getByLabelText('Attach files'),
      new File(['image'], 'screen.png', { type: 'image/png' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not upload comment files. Try again.',
    );
    expect(screen.getByLabelText('New comment')).toHaveValue('Keep with attachment');
    expect(screen.getByRole('button', { name: 'Remove screen.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comment' })).toBeEnabled();
  });
});
