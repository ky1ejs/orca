import { sweepUploads } from './attachments/signed.js';
import './graphql-dev-mode.js';
import { createYoga, type Plugin } from 'graphql-yoga';
import { GraphQLError, type DefinitionNode, type SelectionNode } from 'graphql';
import { makeHandler, handleProtocols } from 'graphql-ws/use/bun';
import { schema } from './schema/index.js';
import { prisma } from './db/client.js';
import { waitForDatabase } from './db/create-prisma-client.js';
import { pubsub } from './pubsub.js';
import { verifyJwt } from './auth/jwt.js';
import { clientIpFromRequest } from './auth/sign-in-limiter.js';
import { handleGitHubWebhook } from './webhooks/github.js';
import { handleGitHubCallback } from './webhooks/github-callback.js';
import { webAppOrigin } from './http-origin.js';
import { TASK_LINK_PATH_PREFIX, handleTaskLinkPage } from './webhooks/task-link-page.js';
import { handleGitHubOAuthCallback } from './webhooks/github-oauth.js';
import type { ServerContext } from './context.js';
import { createLoaders } from './loaders.js';
import { createMcpHandler } from './mcp/server.js';
import { createOAuthHandler, pruneOAuthGrants } from './oauth/index.js';
import { assertPublicUrlConfigured } from './oauth/config.js';
import {
  ATTACHMENT_LINK_PATH_PREFIX,
  ATTACHMENT_PATH_PREFIX,
  createAttachmentHandler,
  handleAttachmentLink,
} from './attachments/route.js';
import { attachmentStorageFromEnv, setAttachmentStorage } from './attachments/storage.js';
import { mailerFromEnv, setMailer } from './notifications/mailer.js';
import {
  pruneNotificationEmails,
  sendDueNotificationEmails,
} from './notifications/notification-email.js';
import {
  MAX_PUBLIC_API_BODY_BYTES,
  PUBLIC_API_PREFIX,
  createPublicApiHandler,
} from './api/v1/handler.js';
import { sweepStaleIdempotencyKeys } from './api/v1/idempotency-sweep.js';
import { webhookConfigFromEnv } from './outgoing-webhooks/config.js';
import { startOutgoingWebhooks } from './outgoing-webhooks/start.js';
import { pruneChangeEvents } from './change-feed/read.js';

assertPublicUrlConfigured();

const PUBLIC_MUTATIONS = ['login', 'register'];

// Plugin that enforces auth on all operations except public mutations
function useAuth(): Plugin<ServerContext> {
  return {
    onExecute({ args }) {
      const operation = args.document.definitions.find(
        (def: DefinitionNode) => def.kind === 'OperationDefinition',
      );
      if (
        operation &&
        operation.kind === 'OperationDefinition' &&
        operation.operation === 'mutation'
      ) {
        const allPublic = operation.selectionSet.selections.every(
          (sel: SelectionNode) => sel.kind === 'Field' && PUBLIC_MUTATIONS.includes(sel.name.value),
        );
        if (allPublic) return;
      }

      // Require auth for everything else
      if (!args.contextValue.userId) {
        throw new GraphQLError('Missing or invalid authentication', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }
    },
  };
}

const yoga = createYoga({
  schema,
  cors: { origin: '*', credentials: true },
  plugins: [useAuth()],
  context: async ({ request }): Promise<ServerContext> => {
    const base = {
      prisma,
      pubsub,
      userId: '',
      loaders: createLoaders(prisma),
      clientIp: clientIpFromRequest(request),
    };
    const header = request.headers.get('authorization');
    if (!header) return base;
    const token = header.replace('Bearer ', '');
    try {
      const payload = await verifyJwt(token);
      return { ...base, userId: payload.sub };
    } catch {
      return base;
    }
  },
  graphqlEndpoint: '/graphql',
});

const handleMcpRequest = createMcpHandler({ schema, baseContext: { prisma, pubsub } });
const handleOAuthRequest = createOAuthHandler(prisma);
const handleAttachmentRequest = createAttachmentHandler(prisma);
const handlePublicApiRequest = createPublicApiHandler({ prisma, pubsub });

const attachmentStorage = attachmentStorageFromEnv();
setAttachmentStorage(attachmentStorage);
console.log(
  attachmentStorage
    ? `Attachment storage: ${attachmentStorage.kind}`
    : 'Attachment storage is not configured; attachments are unavailable',
);

const PORT = Number(process.env.PORT ?? 4000);

const wsHandler = makeHandler({
  schema,
  // userId is resolved once in onConnect and stashed on ctx.extra
  context: (ctx) =>
    ({
      prisma,
      pubsub,
      userId: (ctx.extra as { userId?: string }).userId ?? '',
      loaders: createLoaders(prisma),
    }) satisfies ServerContext,
  onConnect: async (ctx) => {
    const token = ctx.connectionParams?.token as string | undefined;
    if (!token) {
      console.log('ws:connect rejected — no token');
      return false;
    }
    try {
      const payload = await verifyJwt(token);
      (ctx.extra as unknown as { userId: string }).userId = payload.sub;
      console.log(`ws:connect userId=${payload.sub}`);
      return true;
    } catch {
      console.log('ws:connect rejected — invalid token');
      return false;
    }
  },
  onClose: (_ctx, code, reason) => {
    console.log(`ws:close code=${code ?? 'none'} reason=${reason ?? 'none'}`);
  },
});

// Nothing connects until the first query, so check the database now: a bad
// DATABASE_URL, TLS or certificate setting stops the deploy here instead of
// failing every request.
try {
  await waitForDatabase(prisma);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const server = Bun.serve({
  port: PORT,
  hostname: '0.0.0.0',
  // The largest request any route takes is the public API's task intake.
  maxRequestBodySize: MAX_PUBLIC_API_BODY_BYTES,
  async fetch(request, server) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      // The browser build of the web app polls this from another origin.
      return new Response('ok', {
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
    if (url.pathname === '/webhooks/github' && request.method === 'POST') {
      return handleGitHubWebhook(request);
    }
    if (url.pathname === '/github/callback' && request.method === 'GET') {
      return handleGitHubCallback(request);
    }
    if (url.pathname === '/github/oauth/callback' && request.method === 'GET') {
      return handleGitHubOAuthCallback(request);
    }

    if (url.pathname.startsWith(TASK_LINK_PATH_PREFIX)) {
      return handleTaskLinkPage(request, url.pathname);
    }

    if (url.pathname.startsWith(PUBLIC_API_PREFIX)) {
      return handlePublicApiRequest(request, url);
    }
    if (url.pathname.startsWith(ATTACHMENT_LINK_PATH_PREFIX)) {
      return handleAttachmentLink(request, url.pathname);
    }
    if (url.pathname.startsWith(ATTACHMENT_PATH_PREFIX)) {
      return handleAttachmentRequest(request, url.pathname);
    }

    if (url.pathname === '/mcp') {
      return handleMcpRequest(request);
    }

    if (url.pathname.startsWith('/.well-known/') || url.pathname.startsWith('/oauth/')) {
      const oauthResponse = await handleOAuthRequest(request, url.pathname);
      if (oauthResponse) return oauthResponse;
    }

    if (url.pathname === '/graphql' && request.headers.get('upgrade') === 'websocket') {
      const protocol = handleProtocols(request.headers.get('sec-websocket-protocol') || '');
      if (!protocol) {
        return new Response('Bad Request', { status: 400 });
      }
      if (!server.upgrade(request, { headers: { 'sec-websocket-protocol': protocol } })) {
        return new Response('WebSocket upgrade failed', { status: 500 });
      }
      return undefined;
    }

    return yoga.fetch(request);
  },
  websocket: wsHandler,
});

console.log(`Orca server running at http://0.0.0.0:${server.port}/graphql`);

// Prune old webhook deliveries (>7 days) on startup
prisma.webhookDelivery
  .deleteMany({
    where: { processedAt: { lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
  })
  .then((result) => {
    if (result.count > 0) {
      console.log(`Pruned ${result.count} old webhook deliveries`);
    }
  })
  .catch(() => {
    // Non-critical — log and continue
  });

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

function pruneOAuth() {
  pruneOAuthGrants(prisma)
    .then((count) => {
      if (count > 0) console.log(`Pruned ${count} expired OAuth grants and unused clients`);
    })
    .catch((err) => {
      console.error('oauth:prune failed', err);
    });
}
pruneOAuth();
setInterval(pruneOAuth, PRUNE_INTERVAL_MS).unref();

function pruneChangeFeed() {
  pruneChangeEvents(prisma)
    .then((count) => {
      if (count > 0) console.log(`Pruned ${count} change feed events older than a week`);
    })
    .catch((err) => console.error('change feed: prune failed', err));
}
pruneChangeFeed();
setInterval(pruneChangeFeed, PRUNE_INTERVAL_MS).unref();

const IDEMPOTENCY_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

function sweepIdempotencyKeys() {
  void sweepUploads(prisma).catch(() => console.error('Attachment cleanup failed'));
  sweepStaleIdempotencyKeys(prisma, attachmentStorage)
    .then((count) => {
      if (count > 0) console.log(`Released ${count} idempotency keys from unfinished requests`);
    })
    .catch((err) => console.error('api:idempotency sweep failed', err));
}
sweepIdempotencyKeys();
setInterval(sweepIdempotencyKeys, IDEMPOTENCY_SWEEP_INTERVAL_MS).unref();

const NOTIFICATION_EMAIL_INTERVAL_MS = 30 * 1000;

const appUrl = webAppOrigin();
console.log(
  appUrl
    ? 'Web app links: on'
    : "Web app links are off, so task link pages and emails can't open the web app; set ORCA_APP_URL to its http(s) address to turn them on",
);

const mailer = mailerFromEnv();
setMailer(mailer);
if (mailer) {
  // A round can outlast the interval when sends are slow; skip a tick rather than overlap.
  let sendingNotificationEmails = false;
  setInterval(() => {
    if (sendingNotificationEmails) return;
    sendingNotificationEmails = true;
    sendDueNotificationEmails(prisma, mailer, { appUrl })
      .then((count) => {
        if (count > 0) console.log(`Sent ${count} notification emails`);
      })
      .catch((err) => console.error('notifications: email round failed', err))
      .finally(() => {
        sendingNotificationEmails = false;
      });
  }, NOTIFICATION_EMAIL_INTERVAL_MS).unref();
  setInterval(() => {
    pruneNotificationEmails(prisma)
      .then((count) => {
        if (count > 0) console.log(`Pruned ${count} old notification email rows`);
      })
      .catch((err) => console.error('notifications: email prune failed', err));
  }, PRUNE_INTERVAL_MS).unref();
  console.log('Notification emails: on');
} else {
  console.log('Notification emails are off; set RESEND_API_KEY and EMAIL_FROM to turn them on');
}

const webhookConfig = webhookConfigFromEnv();
if (webhookConfig) {
  startOutgoingWebhooks(prisma, webhookConfig);
  console.log(
    webhookConfig.allowPrivateUrls
      ? 'Outgoing webhooks: on, private URLs allowed (development only)'
      : 'Outgoing webhooks: on',
  );
} else {
  console.log('Outgoing webhooks are off; set WEBHOOK_SIGNING_KEY to turn them on');
}

export { server };
