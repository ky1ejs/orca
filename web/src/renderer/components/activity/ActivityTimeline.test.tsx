// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  AttachmentKind,
  AuditAction,
  AuditActorType,
  PullRequestStatus,
  type ActivityConnectionFragment,
  type CommentFieldsFragment,
} from '../../graphql/__generated__/generated.js';
import { ActivityTimeline, describeChange } from './ActivityTimeline.js';

afterEach(cleanup);

function comment(overrides: Partial<CommentFieldsFragment>): CommentFieldsFragment {
  return {
    __typename: 'Comment',
    id: 'c1',
    body: 'Full comment body',
    headline: null,
    authorLabel: null,
    createdAt: '2026-12-28T11:00:00.000Z',
    author: { __typename: 'User', id: 'u1', name: 'Kyle' },
    attachments: [],
    ...overrides,
  };
}

function edge(
  id: string,
  createdAt: string,
  changes: Array<{ field: string; oldValue: string | null; newValue: string | null }>,
  action = AuditAction.Updated,
): ActivityConnectionFragment['edges'][number] {
  return {
    __typename: 'AuditEventEdge',
    cursor: id,
    node: {
      __typename: 'AuditEvent',
      id,
      action,
      actorType: AuditActorType.USER,
      actor: { __typename: 'User', id: 'u2', name: 'Morgan' },
      changes,
      createdAt,
    },
  };
}

describe('task activity timeline', () => {
  it('mixes comments and status changes newest first and omits metadata changes', () => {
    const older = edge('e1', '2026-12-28T10:00:00.000Z', [
      { field: 'status', oldValue: 'TODO', newValue: 'IN_PROGRESS' },
      { field: 'metadata', oldValue: null, newValue: 'owner=agent' },
    ]);
    const newer = comment({
      id: 'c2',
      body: 'Person comment',
      createdAt: '2026-12-28T12:00:00.000Z',
    });
    render(
      <ActivityTimeline
        edges={[older]}
        comments={[newer]}
        hideMetadataChanges
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Person comment');
    expect(items[1]).toHaveTextContent('changed status from Todo to In Progress');
    expect(items[1]).not.toHaveTextContent('metadata');
  });

  it('keeps people comments full and opens a headed agent comment when clicked', async () => {
    render(
      <ActivityTimeline
        edges={[]}
        comments={[
          comment({ id: 'person', body: 'Read [the specification](https://example.com/spec).' }),
          comment({
            id: 'agent',
            authorLabel: 'Build agent',
            headline: 'Tests passed',
            body: 'See [the build log](https://example.com/build).',
            attachments: [
              {
                __typename: 'MessageImage',
                id: 'build-log',
                filename: 'build.log',
                mimeType: 'text/plain',
                kind: AttachmentKind.Text,
                byteSize: 128,
              },
            ],
          }),
        ]}
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByRole('link', { name: 'the specification' })).toHaveAttribute(
      'href',
      'https://example.com/spec',
    );
    expect(screen.queryByRole('link', { name: 'the build log' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download build.log' })).toBeNull();
    const milestone = screen.getByRole('button', { name: 'Build agent: Tests passed' });
    expect(milestone).toHaveAttribute('aria-expanded', 'false');
    milestone.focus();
    await userEvent.keyboard('{Enter}');
    expect(milestone).toHaveFocus();
    expect(milestone).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Posted by Kyle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download build.log' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'the build log' })).toHaveAttribute(
      'href',
      'https://example.com/build',
    );
    await userEvent.keyboard('{Enter}');
    expect(milestone).toHaveFocus();
    expect(milestone).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'the build log' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download build.log' })).toBeNull();
  });

  it('can show the only unheaded agent comment when a milestone is present', async () => {
    render(
      <ActivityTimeline
        edges={[]}
        comments={[
          comment({
            id: 'milestone',
            authorLabel: 'Build agent',
            headline: 'Tests passed',
            body: 'Milestone details',
          }),
          comment({ id: 'update', authorLabel: 'Build agent', body: 'Detailed progress update' }),
        ]}
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.queryByText('Detailed progress update')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show all comments' }));
    expect(screen.getByText('Detailed progress update')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Build agent: Tests passed' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByText('Milestone details')).toBeNull();
  });

  it('offers another page when all currently loaded audit events are metadata changes', async () => {
    const onLoadMore = vi.fn();
    render(
      <ActivityTimeline
        edges={[
          edge('metadata', '2026-12-28T10:00:00.000Z', [
            { field: 'metadata', oldValue: null, newValue: 'owner=agent' },
          ]),
        ]}
        hideMetadataChanges
        hasNextPage
        loading={false}
        onLoadMore={onLoadMore}
      />,
    );
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.queryByText('No activity recorded yet')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it('keeps lifecycle events with no field changes', () => {
    render(
      <ActivityTimeline
        edges={[
          edge('archive', '2026-12-28T12:00:00.000Z', [], AuditAction.Archived),
          edge('create', '2026-12-28T10:00:00.000Z', [], AuditAction.Created),
        ]}
        hideMetadataChanges
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    const [archive, creation] = screen.getAllByRole('listitem');
    expect(archive).toHaveTextContent('deleted this');
    expect(creation).toHaveTextContent('created this');
  });

  it('folds unheaded agent comments and keeps the newest visible when all lack headlines', async () => {
    render(
      <ActivityTimeline
        edges={[]}
        comments={[
          comment({
            id: 'newest',
            authorLabel: 'Build agent',
            body: 'Newest update',
            createdAt: '2026-12-28T12:00:00.000Z',
          }),
          comment({
            id: 'older',
            authorLabel: 'Build agent',
            body: 'Older update',
            createdAt: '2026-12-28T11:00:00.000Z',
          }),
        ]}
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByText('Newest update')).toBeInTheDocument();
    expect(screen.queryByText('Older update')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show all comments' }));
    expect(screen.getByText('Older update')).toBeInTheDocument();
  });

  it('shows linked pull requests in the same list', () => {
    render(
      <ActivityTimeline
        edges={[]}
        pullRequests={[
          {
            __typename: 'PullRequest',
            id: 'pr1',
            number: 42,
            title: 'Add task activity',
            url: 'https://github.com/ky1ejs/orca/pull/42',
            status: PullRequestStatus.Open,
            updatedAt: '2026-12-28T12:00:00.000Z',
          },
        ]}
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(
      screen.getByRole('link', { name: /Pull request #42: Add task activity/ }),
    ).toHaveAttribute('href', 'https://github.com/ky1ejs/orca/pull/42');
  });
});

it('still describes status changes after filtering metadata', () => {
  expect(describeChange({ field: 'metadata', oldValue: null, newValue: 'x=y' })).toBe(
    'set metadata x to y',
  );
});
