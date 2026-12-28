import { Client, fetchExchange, subscriptionExchange, mapExchange } from 'urql';
import { type Cache, type Data, cacheExchange } from '@urql/exchange-graphcache';
import { createClient as createWSClient, CloseCode } from 'graphql-ws';
import { getPlatform } from '../platform/usePlatform.js';
import {
  invalidateGraphsForLinks,
  invalidateGraphsShowing,
  taskGraphKeys,
  type ChangedTaskLinks,
} from './task-graph-cache.js';
import { decisionMetadataExchange } from './decision-metadata.js';
import { decisionKeys, invalidateDecisionImpact, invalidateForDecision } from './decision-cache.js';
import { addCommentToCache, invalidateComments } from './comment-cache.js';

export const DECISION_STREAM_READY = 'orca:decision-stream-ready';

type DecisionResult = Parameters<typeof invalidateForDecision>[1];

function invalidateAllWorkspaceQueries(cache: Cache) {
  const fields = cache.inspectFields('Query');
  fields
    .filter((f) => f.fieldName === 'workspace')
    .forEach((f) => {
      cache.invalidate('Query', 'workspace', f.arguments);
    });
}

export const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || __BACKEND_URL__;
export const GRAPHQL_URL = `${BACKEND_URL}/graphql`;
const WS_GRAPHQL_URL = GRAPHQL_URL.replace(/^http/, 'ws');

// Track last-known projectId per task so we can detect project moves
// in the taskChanged subscription handler (cache.resolve can't be used
// because graphcache normalizes the subscription data before the handler runs).
const taskProjectIds = new Map<string, string | null>();

let cachedToken: string | null = null;
let onAuthError: (() => void) | null = null;

export function setOnAuthError(cb: () => void) {
  onAuthError = cb;
}

/**
 * Where the web app keeps the session token. The desktop app keeps it in the
 * main process (safeStorage) instead. Storage can throw (Safari private mode,
 * storage disabled); then only `cachedToken` holds it, until the page closes.
 */
const BROWSER_TOKEN_KEY = 'orca.authToken';

function browserStorage(use: (storage: Storage) => void): void {
  try {
    use(localStorage);
  } catch {
    // Storage unavailable.
  }
}

function readBrowserToken(): string | null {
  let stored: string | null = null;
  browserStorage((storage) => (stored = storage.getItem(BROWSER_TOKEN_KEY)));
  if (stored) return stored;
  // `bun run dev` in a browser signs in as the dev user through web/.env.
  // Production builds ignore it (and the web build refuses to include one).
  return import.meta.env.DEV ? (import.meta.env.VITE_AUTH_TOKEN ?? null) : null;
}

/** The session token, read from wherever this platform keeps it. */
export async function getToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  const platform = getPlatform();
  if (platform.kind === 'electron') {
    cachedToken = await platform.orca.auth.readToken();
  } else {
    cachedToken = readBrowserToken();
  }
  return cachedToken;
}

export function clearCachedToken() {
  cachedToken = null;
}

export async function storeAuthToken(token: string) {
  cachedToken = token;
  const platform = getPlatform();
  if (platform.kind === 'electron') {
    await platform.orca.auth.storeToken(token);
  } else {
    browserStorage((storage) => storage.setItem(BROWSER_TOKEN_KEY, token));
  }
}

/** Forgets the session token: on sign-out, or when the backend rejects it. */
export async function clearAuthToken() {
  clearCachedToken();
  const platform = getPlatform();
  if (platform.kind === 'electron') {
    await platform.orca.auth.clearToken();
  } else {
    browserStorage((storage) => storage.removeItem(BROWSER_TOKEN_KEY));
  }
}

/** Drops a token the backend rejected, so the next sign-in starts fresh. */
export function invalidateToken() {
  if (getPlatform().kind === 'electron') {
    // Do NOT clear the daemon's auth token here — it serves MCP sessions
    // that run independently of the renderer. The daemon token is only
    // cleared on explicit logout (clearAuthToken).
    clearCachedToken();
  } else {
    // The browser keeps nothing else that uses the token, so forget it;
    // otherwise a reload would sign in with the rejected token again.
    void clearAuthToken();
  }
}

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Downloads a task attachment with the user's session token. A 401 is handled
 * like the GraphQL client's auth errors: the cached token is dropped and the
 * app is told to sign in again.
 */
export async function fetchAttachmentResponse(
  attachmentId: string,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await fetch(`${BACKEND_URL}/attachments/${encodeURIComponent(attachmentId)}`, {
    headers: authHeaders(await getToken()),
    signal,
  });
  if (res.status === 401) {
    clearCachedToken();
    onAuthError?.();
  }
  if (!res.ok) throw new Error(`Attachment download failed (${res.status})`);
  return res;
}

export async function fetchAttachment(attachmentId: string, signal?: AbortSignal): Promise<Blob> {
  return (await fetchAttachmentResponse(attachmentId, signal)).blob();
}

function isForbiddenClose(event: unknown): boolean {
  return (
    event != null &&
    typeof event === 'object' &&
    'code' in event &&
    event.code === CloseCode.Forbidden
  );
}

const authErrorExchange = mapExchange({
  onResult(result) {
    const errors = result.error?.graphQLErrors;
    if (errors?.some((e) => e.extensions?.code === 'UNAUTHENTICATED')) {
      cachedToken = null;
      onAuthError?.();
    }
  },
});

export interface GraphQLClientHandle {
  client: Client;
  dispose: () => void;
}

export async function createGraphQLClient(): Promise<GraphQLClientHandle> {
  const token = await getToken();

  if (!token) {
    console.warn('No auth token found — user needs to log in');
  }

  const wsClient = createWSClient({
    url: WS_GRAPHQL_URL,
    connectionParams: () => ({ token: cachedToken }),
    // Retry indefinitely on transient failures (network blips, server restarts).
    // Auth failures (4403 Forbidden) are excluded via shouldRetry below.
    retryAttempts: Infinity,
    retryWait: async (retries) => {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** retries, 30_000)));
    },
    shouldRetry: (errOrCloseEvent) => !isForbiddenClose(errOrCloseEvent),
    keepAlive: 10_000,
    on: {
      // authErrorExchange only sees HTTP errors, so handle WS auth rejections here
      closed: (event) => {
        if (isForbiddenClose(event)) {
          cachedToken = null;
          onAuthError?.();
        }
      },
    },
  });

  const client = new Client({
    url: GRAPHQL_URL,
    // @urql/core 6 sends queries as GET by default. Keep them as POST so query
    // variables (task ids, search text) stay out of URLs and proxy logs.
    preferGetMethod: false,
    fetchOptions: () => ({
      headers: authHeaders(cachedToken),
    }),
    exchanges: [
      authErrorExchange,
      cacheExchange({
        keys: {
          ...taskGraphKeys,
          ...decisionKeys,
          AuditEventConnection: () => null,
          AuditEventEdge: () => null,
          AuditEventChange: () => null,
          SystemActor: () => null,
          // One per signed-in user, with no id: a fixed key lets the
          // updateNotificationSettings result replace the cached query's copy.
          NotificationSettings: () => 'viewer',
          // A task's metadata entries live inside their task.
          MetadataEntry: () => null,
          // Outcome checks live inside their project.
          ProjectCheck: () => null,
          // Both tasks of a link list it under one id, each with the other
          // task as `relatedTask`. Kept by id, a change to one task would
          // make the other list itself, so each task keeps its own copy.
          TaskRelationship: () => null,
        },
        updates: {
          Mutation: {
            createWorkspace(_result, _args, cache) {
              cache.invalidate('Query', 'workspaces');
            },
            updateWorkspace(_result, _args, cache) {
              cache.invalidate('Query', 'workspaces');
              invalidateAllWorkspaceQueries(cache);
            },
            deleteWorkspace(_result, args, cache) {
              cache.invalidate({ __typename: 'Workspace', id: args.id as string });
              cache.invalidate('Query', 'workspaces');
              invalidateAllWorkspaceQueries(cache);
            },
            createProject(_result, _args, cache) {
              cache.invalidate('Query', 'workspaces');
              invalidateAllWorkspaceQueries(cache);
            },
            archiveProject(result, _args, cache) {
              if (result.archiveProject) invalidateDecisionImpact(cache);
            },
            deleteProject(_result, args, cache) {
              cache.invalidate({ __typename: 'Project', id: args.id as string });
              cache.invalidate('Query', 'workspaces');
              invalidateAllWorkspaceQueries(cache);
            },
            createTask(_result, _args, cache) {
              const task = _result.createTask as { projectId: string | null } | undefined;
              if (task) {
                if (task.projectId) {
                  invalidateDecisionImpact(cache);
                  cache.invalidate({ __typename: 'Project', id: task.projectId }, 'tasks');
                }
                cache.invalidate('Query', 'workspaces');
                invalidateAllWorkspaceQueries(cache);
              }
            },
            updateTask(result, args, cache) {
              const input = args.input as { status?: unknown; projectId?: unknown };
              if (
                result.updateTask &&
                (input.status !== undefined || input.projectId !== undefined)
              ) {
                invalidateDecisionImpact(cache);
              }
            },
            archiveTask(result, _args, cache) {
              if (result.archiveTask) invalidateDecisionImpact(cache);
            },
            deleteTask(_result, args, cache) {
              cache.invalidate({ __typename: 'Task', id: args.id as string });
              cache.invalidate('Query', 'workspaces');
              invalidateAllWorkspaceQueries(cache);
            },
            addMember(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            removeMember(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
              cache.invalidate('Query', 'workspaces');
            },
            updateMemberRole(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            cancelInvitation(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            createLabel(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            updateLabel(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            deleteLabel(_result, args, cache) {
              cache.invalidate({ __typename: 'Label', id: args.id as string });
              invalidateAllWorkspaceQueries(cache);
            },
            completeGitHubInstallation(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            removeGitHubInstallation(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            updateObservedRepositories(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            updateWorkspaceSettings(_result, _args, cache) {
              invalidateAllWorkspaceQueries(cache);
            },
            acceptInvitation(_result, _args, cache) {
              cache.invalidate('Query', 'workspaces');
              cache.invalidate('Query', 'pendingInvitations');
            },
            declineInvitation(_result, _args, cache) {
              cache.invalidate('Query', 'pendingInvitations');
            },
            answerDecision(result, _args, cache) {
              invalidateForDecision(cache, result.answerDecision as DecisionResult);
            },
            cancelDecision(result, _args, cache) {
              invalidateForDecision(cache, result.cancelDecision as DecisionResult);
            },
            reopenDecision(result, _args, cache) {
              invalidateForDecision(cache, result.reopenDecision as DecisionResult);
            },
            addComment(result, args, cache) {
              addCommentToCache(
                cache,
                args.input as Parameters<typeof addCommentToCache>[1],
                result.addComment as Data | null,
              );
            },
          },
          Subscription: {
            decisionChanged(result, _args, cache) {
              const decision = result.decisionChanged as (DecisionResult & { id: string }) | null;
              invalidateForDecision(cache, decision ?? undefined);
              if (decision) invalidateComments(cache, { __typename: 'Decision', id: decision.id });
            },
            myDecisionChanged(result, _args, cache) {
              const event = result.myDecisionChanged as {
                decision: (NonNullable<DecisionResult> & { id: string }) | null;
              } | null;
              if (!event) return;
              // An uncached or failed initial query cannot be refreshed by invalidation.
              const refreshAfterQuery =
                !event.decision ||
                !cache.inspectFields('Query').some((field) => field.fieldName === 'myDecisions');
              if (event.decision) {
                invalidateForDecision(cache, event.decision);
                invalidateComments(cache, { __typename: 'Decision', id: event.decision.id });
              }
              if (!event.decision) {
                for (const field of cache.inspectFields('Query')) {
                  if (field.fieldName === 'home')
                    cache.invalidate('Query', 'home', field.arguments);
                }
              }
              if (refreshAfterQuery && typeof window !== 'undefined') {
                window.dispatchEvent(new Event(DECISION_STREAM_READY));
              }
            },
            projectChanged(_result, _args, cache) {
              const project = _result.projectChanged as
                { id: string; initiativeId: string | null } | undefined;
              if (project) {
                // Read old initiativeId before invalidating so we can update
                // both old and new initiative when a project moves between them.
                const oldInitiativeId = cache.resolve(
                  { __typename: 'Project', id: project.id },
                  'initiativeId',
                ) as string | null;

                invalidateDecisionImpact(cache);
                cache.invalidate({ __typename: 'Project', id: project.id });
                if (project.initiativeId) {
                  cache.invalidate(
                    { __typename: 'Initiative', id: project.initiativeId },
                    'projects',
                  );
                }
                if (oldInitiativeId && oldInitiativeId !== project.initiativeId) {
                  cache.invalidate({ __typename: 'Initiative', id: oldInitiativeId }, 'projects');
                }
              }
            },
            taskDeleted(result, args, cache) {
              const taskId = result.taskDeleted as string | undefined;
              if (!taskId) return;
              invalidateDecisionImpact(cache);
              taskProjectIds.delete(taskId);
              invalidateGraphsShowing(cache, taskId);
              // Drop the task, and every list it could appear in.
              cache.invalidate({ __typename: 'Task', id: taskId });
              invalidateAllWorkspaceQueries(cache);
              const workspaceId = (args as { workspaceId?: string }).workspaceId;
              if (workspaceId) cache.invalidate({ __typename: 'Workspace', id: workspaceId });
            },
            taskChanged(_result, _args, cache) {
              const task = _result.taskChanged as
                (ChangedTaskLinks & { projectId: string | null }) | undefined;
              if (task) {
                // Adding or removing a link sends this event for both of its
                // tasks. Other edits reach a graph through the Task entity, so
                // only a graph whose links no longer match is fetched again.
                invalidateDecisionImpact(cache);
                invalidateGraphsForLinks(cache, task);
                invalidateComments(cache, { __typename: 'Task', id: task.id });

                // graphcache auto-normalization already updated this task entity
                // with the subscription data. Do NOT invalidate the entity — that
                // destroys fresh data and forces a network refetch that causes the
                // task detail and sidebar to flash.

                // Detect project moves by comparing against the last-known
                // projectId. We can't use cache.resolve here because graphcache
                // has already normalized the subscription data by the time this
                // handler runs, so the cached value is already the new one.
                const oldProjectId = taskProjectIds.get(task.id);
                taskProjectIds.set(task.id, task.projectId);

                if (oldProjectId !== undefined && oldProjectId !== task.projectId) {
                  if (task.projectId) {
                    cache.invalidate({ __typename: 'Project', id: task.projectId }, 'tasks');
                  }
                  if (oldProjectId) {
                    cache.invalidate({ __typename: 'Project', id: oldProjectId }, 'tasks');
                  }
                  const workspaceId = (_args as { workspaceId?: string }).workspaceId;
                  if (workspaceId) {
                    cache.invalidate({ __typename: 'Workspace', id: workspaceId }, 'tasks', {
                      unassociatedOnly: true,
                    });
                  }
                }
              }
            },
          },
        },
      }),
      decisionMetadataExchange,
      fetchExchange,
      subscriptionExchange({
        forwardSubscription(operation) {
          return {
            subscribe(sink) {
              const dispose = wsClient.subscribe(
                { query: operation.query!, variables: operation.variables },
                sink,
              );
              return { unsubscribe: dispose };
            },
          };
        },
      }),
    ],
  });

  return {
    client,
    dispose: () => wsClient.dispose(),
  };
}
