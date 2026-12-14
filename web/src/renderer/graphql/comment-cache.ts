import type { Cache, Data } from '@urql/exchange-graphcache';

type Subject = { __typename: 'Task' | 'Project' | 'Decision'; id: string };

interface AddCommentInput {
  taskId?: string | null;
  projectId?: string | null;
  decisionId?: string | null;
}

function subjectOf(input: AddCommentInput): Subject | null {
  if (input.taskId) return { __typename: 'Task', id: input.taskId };
  if (input.projectId) return { __typename: 'Project', id: input.projectId };
  if (input.decisionId) return { __typename: 'Decision', id: input.decisionId };
  return null;
}

/**
 * Puts a comment someone just added at the top of its subject's cached
 * comment lists, so it shows without a fetch. A list filtered by `since`
 * is fetched again instead, since the filter decides whether it belongs.
 */
export function addCommentToCache(cache: Cache, input: AddCommentInput, comment: Data | null) {
  const subject = subjectOf(input);
  const key = comment ? cache.keyOfEntity(comment) : null;
  if (!subject || !key) return;
  for (const field of cache.inspectFields(subject)) {
    if (field.fieldName !== 'comments') continue;
    const links = cache.resolve(subject, field.fieldName, field.arguments ?? undefined);
    if (field.arguments?.since || !Array.isArray(links)) {
      cache.invalidate(subject, field.fieldName, field.arguments ?? undefined);
    } else if (!links.includes(key)) {
      cache.link(subject, field.fieldName, field.arguments ?? undefined, [
        key,
        ...(links as string[]),
      ]);
    }
  }
}

/**
 * Fetches a subject's comments again after it changed, since a change event
 * is also how another person's new comment reaches this client.
 */
export function invalidateComments(cache: Cache, subject: Subject) {
  for (const field of cache.inspectFields(subject)) {
    if (field.fieldName === 'comments') {
      cache.invalidate(subject, field.fieldName, field.arguments ?? undefined);
    }
  }
}
