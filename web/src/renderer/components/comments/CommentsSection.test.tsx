// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import type { CommentFieldsFragment } from '../../graphql/__generated__/generated.js';
import { CommentsSectionContent } from './CommentsSection.js';

afterEach(cleanup);

function comment(overrides: Partial<CommentFieldsFragment>): CommentFieldsFragment {
  return {
    __typename: 'Comment',
    images: [],
    id: 'c1',
    body: 'Hello',
    authorLabel: null,
    createdAt: new Date().toISOString(),
    author: { __typename: 'User', id: 'u1', name: 'Kyle' },
    ...overrides,
  };
}

function renderComments(
  comments: CommentFieldsFragment[],
  onAdd = vi.fn().mockResolvedValue(null),
  loadError: string | null = null,
) {
  render(
    <CommentsSectionContent
      comments={comments}
      loading={false}
      loadError={loadError}
      onAdd={onAdd}
    />,
  );
  return onAdd;
}

describe('CommentsSectionContent', () => {
  it('lists comments oldest first', () => {
    renderComments([comment({ id: 'c2', body: 'Second' }), comment({ id: 'c1', body: 'First' })]);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('First');
    expect(items[1]).toHaveTextContent('Second');
  });

  it("shows an agent's label with the account it posted through", () => {
    renderComments([comment({ authorLabel: 'Pillar loop' })]);
    expect(screen.getByText('Pillar loop')).toBeInTheDocument();
    expect(screen.getByText(/via Kyle/)).toBeInTheDocument();
  });

  it('names a comment whose author was deleted', () => {
    renderComments([comment({ author: null })]);
    expect(screen.getByText('Deleted user')).toBeInTheDocument();
  });

  it('adds a trimmed comment and clears the box', async () => {
    const onAdd = renderComments([]);
    const button = screen.getByRole('button', { name: 'Comment' });
    expect(button).toBeDisabled();

    await userEvent.type(screen.getByLabelText('New comment'), '  Looks good  ');
    await userEvent.click(button);

    expect(onAdd).toHaveBeenCalledWith('Looks good');
    await waitFor(() => expect(screen.getByLabelText('New comment')).toHaveValue(''));
  });

  it('keeps the draft and shows the error when adding fails', async () => {
    renderComments([], vi.fn().mockResolvedValue('Comment is too long.'));
    await userEvent.type(screen.getByLabelText('New comment'), 'Draft');
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Comment is too long.');
    expect(screen.getByLabelText('New comment')).toHaveValue('Draft');
  });

  it('says when only the newest comments are shown', () => {
    renderComments(Array.from({ length: 200 }, (_, i) => comment({ id: `c${i}` })));
    expect(screen.getByText('Showing the newest 200 comments.')).toBeInTheDocument();
  });

  it('says when comments failed to load', () => {
    renderComments([], undefined, 'Not found');
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load comments: Not found");
  });
});

it('sends selected images and clears them after posting', async () => {
  const onAdd = renderComments([]);
  await userEvent.type(screen.getByLabelText('New comment'), 'Screenshot');
  await userEvent.upload(
    screen.getByLabelText('Attach images'),
    new File(['abc'], 'screen.png', { type: 'image/png' }),
  );
  await screen.findByRole('button', { name: 'Remove screen.png' });
  await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
  expect(onAdd).toHaveBeenCalledWith('Screenshot', [
    { mimeType: 'image/png', contentBase64: 'YWJj' },
  ]);
  expect(screen.queryByText(/screen\.png/)).toBeNull();
});

it('keeps images on failure and lets the author remove them before retrying', async () => {
  const onAdd = renderComments(
    [],
    vi.fn().mockResolvedValueOnce('Upload failed').mockResolvedValue(null),
  );
  await userEvent.type(screen.getByLabelText('New comment'), 'Try again');
  await userEvent.upload(
    screen.getByLabelText('Attach images'),
    new File(['abc'], 'photo.jpg', { type: 'image/jpeg' }),
  );
  await screen.findByRole('button', { name: 'Remove photo.jpg' });
  await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Upload failed');
  await userEvent.click(screen.getByRole('button', { name: 'Remove photo.jpg' }));
  await userEvent.click(screen.getByRole('button', { name: 'Comment' }));
  expect(onAdd).toHaveBeenLastCalledWith('Try again');
});
