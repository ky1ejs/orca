// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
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
): ActivityConnectionFragment['edges'][number] {
  return {
    __typename: 'AuditEventEdge',
    cursor: id,
    node: {
      __typename: 'AuditEvent',
      id,
      action: AuditAction.Updated,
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
          comment({ id: 'person', body: 'Person full text' }),
          comment({
            id: 'agent',
            authorLabel: 'Build agent',
            headline: 'Tests passed',
            body: 'Agent full details',
          }),
        ]}
        hasNextPage={false}
        loading={false}
        onLoadMore={() => undefined}
      />,
    );
    expect(screen.getByText('Person full text')).toBeInTheDocument();
    expect(screen.queryByText('Agent full details')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Build agent: Tests passed/ }));
    expect(screen.getByText('Agent full details')).toBeInTheDocument();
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
