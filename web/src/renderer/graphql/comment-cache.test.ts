import { describe, expect, it, vi } from 'vitest';
import type { Cache } from '@urql/exchange-graphcache';
import { addCommentToCache, invalidateComments } from './comment-cache.js';

type Args = Record<string, unknown> | null;

/** A cache holding one task's comment lists, keyed by their arguments. */
function fakeCache(lists: { arguments: Args; links: string[] | null }[]) {
  return {
    keyOfEntity: (data: { __typename: string; id: string }) => `${data.__typename}:${data.id}`,
    inspectFields: vi.fn((entity: { id: string }) =>
      entity.id === 't1'
        ? [
            { fieldName: 'title', arguments: null },
            ...lists.map((list) => ({ fieldName: 'comments', arguments: list.arguments })),
          ]
        : [],
    ),
    resolve: vi.fn(
      (_entity: unknown, _field: string, args?: Args) =>
        lists.find((list) => JSON.stringify(list.arguments ?? undefined) === JSON.stringify(args))
          ?.links ?? null,
    ),
    link: vi.fn(),
    invalidate: vi.fn(),
  } as unknown as Cache & {
    link: ReturnType<typeof vi.fn>;
    invalidate: ReturnType<typeof vi.fn>;
  };
}

const task = { __typename: 'Task', id: 't1' };
const newComment = { __typename: 'Comment', id: 'c2' };

describe('addCommentToCache', () => {
  it('puts the new comment at the top of its task’s lists', () => {
    const cache = fakeCache([{ arguments: { first: 200 }, links: ['Comment:c1'] }]);

    addCommentToCache(cache, { taskId: 't1' }, newComment);

    expect(cache.link).toHaveBeenCalledWith(task, 'comments', { first: 200 }, [
      'Comment:c2',
      'Comment:c1',
    ]);
    expect(cache.invalidate).not.toHaveBeenCalled();
  });

  it('adds it once when the list already has it', () => {
    const cache = fakeCache([{ arguments: { first: 200 }, links: ['Comment:c2'] }]);
    addCommentToCache(cache, { taskId: 't1' }, newComment);
    expect(cache.link).not.toHaveBeenCalled();
  });

  it('fetches a list filtered by since again', () => {
    const since = { since: '2026-12-01T00:00:00.000Z' };
    const cache = fakeCache([{ arguments: since, links: ['Comment:c1'] }]);

    addCommentToCache(cache, { taskId: 't1' }, newComment);

    expect(cache.invalidate).toHaveBeenCalledWith(task, 'comments', since);
    expect(cache.link).not.toHaveBeenCalled();
  });

  it('does nothing for a subject with no cached comments', () => {
    const cache = fakeCache([{ arguments: null, links: ['Comment:c1'] }]);
    addCommentToCache(cache, { projectId: 'p1' }, newComment);
    expect(cache.link).not.toHaveBeenCalled();
    expect(cache.invalidate).not.toHaveBeenCalled();
  });
});

describe('invalidateComments', () => {
  it('drops each cached comment list of the subject and nothing else', () => {
    const cache = fakeCache([
      { arguments: null, links: [] },
      { arguments: { first: 200 }, links: [] },
    ]);

    invalidateComments(cache, { __typename: 'Task', id: 't1' });

    expect(cache.invalidate.mock.calls).toEqual([
      [task, 'comments', undefined],
      [task, 'comments', { first: 200 }],
    ]);
  });
});
