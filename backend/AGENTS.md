# Backend (@orca/backend)

Bun + GraphQL (graphql-yoga) + Prisma + Postgres server for shared collaborative state.

## Bootstrapping

`scripts/setup backend` from the repo root runs the install and code generation steps below in one go. CI uses it.

```bash
# 1. Install dependencies from the lockfile
bun install --frozen-lockfile

# 2. Start Postgres (from repo root)
docker compose up -d

# 3. Copy env and configure
cp .env.example .env
# Requires: DATABASE_URL, JWT_SECRET, INVITE_CODE, PORT (default 4000)
# ATTACHMENT_LINK_ORIGIN: production uses https://orca-api.kylejs.dev for hosted
# MCP signed upload and download links. Keep PUBLIC_URL for app links, saved
# attachment references and OAuth.
# PUBLIC_URL: origin used in OAuth metadata. Required when NODE_ENV=production;
# optional locally (defaults to the request's host)
# ORCA_APP_URL: the web app's address, for links to it from emails, task link pages, and copied desktop attachment links
# RESEND_API_KEY, EMAIL_FROM: notification emails (optional, see below)
# WEBHOOK_SIGNING_KEY, WEBHOOK_ALLOW_PRIVATE_URLS: outgoing webhooks (optional, see below)

# 4. Generate Prisma client
bun run db:generate

# 5. Run migrations
bun run db:migrate

# 6. Generate GraphQL types
bun run codegen

# 7. Seed dev user (dev@orca.local / dev-password)
# Auto-run by .orca/bootstrap via `bun run dev-bootstrap`; this is the
# manual fallback if you bootstrap the package directly.
bun run seed:dev
```

## Commands

| Command                 | Description                                                               |
| ----------------------- | ------------------------------------------------------------------------- |
| `bun run dev`           | Start dev server with watch mode                                          |
| `bun run lint`          | ESLint check                                                              |
| `bun run lint:fix`      | ESLint auto-fix                                                           |
| `bun run format`        | Prettier format                                                           |
| `bun run format:check`  | Prettier check                                                            |
| `bun run typecheck`     | TypeScript check (`tsc --noEmit`)                                         |
| `bun run test`          | Run tests (`vitest run`)                                                  |
| `bun run knip`          | Dead code detection                                                       |
| `bun run validate`      | All checks: lint + format:check + knip + typecheck + test                 |
| `bun run codegen`       | Generate GraphQL TypeScript types                                         |
| `bun run db:generate`   | Generate Prisma client                                                    |
| `bun run db:migrate`    | Create/run Prisma migrations, then regenerate the client                  |
| `bun run db:push`       | Push schema to DB without migration, then regenerate                      |
| `bun run seed`          | Create/update a user (`--email`, `--name`, `--password`)                  |
| `bun run seed:dev`      | Create default dev user                                                   |
| `bun run dev-bootstrap` | Seed dev user + (re)mint JWT + write web/.env                             |
| `bun run release`       | Check DATABASE_URL and the database, then migrate (Fly's release command) |

## Code Generation

Two codegen steps, both must be run after schema changes:

1. **Prisma** (`bun run db:generate`) — generates the Prisma client into `src/__generated__/prisma/` from `prisma/schema.prisma`
2. **GraphQL** (`bun run codegen`) — generates `src/__generated__/graphql.ts` from `src/schema/schema.graphql` using `codegen.ts` config. Maps Prisma models to GraphQL types.

## Prisma

Prisma 7, connected through the `@prisma/adapter-pg` driver adapter (decision record 0012).

- **Import models, enums, `Prisma` and the `PrismaClient` type from `src/__generated__/prisma/client.js`** (a relative path), never from `@prisma/client`. `@prisma/client` is only the runtime the generated client loads; knip counts it as used from the schema's generator.
- **Get a client from `src/db/`**: the server shares `prisma` from `client.ts`, which builds it on import; scripts and tests that need their own call `createPrismaClient()` from `create-prisma-client.ts`, which builds nothing on import, so a script can check its environment first. Don't call `new PrismaClient()` directly: it needs the adapter.
- **`DATABASE_URL` keeps its Prisma 6 meaning, or the server stops at startup.** `prismaPgArgs()` in `create-prisma-client.ts` rewrites it for node-postgres and throws on anything it can't carry over:
  - `sslmode` is required unless the host is `localhost`, `127.0.0.1`, `::1` or a Unix socket: Prisma 6 used TLS when the server offered it and fell back to plaintext otherwise, which node-postgres can't do. Only `disable`, `prefer`, `require`, `verify-ca` (with `sslrootcert`) and `verify-full` are accepted. `prefer` and `require` keep libpq semantics (encrypt, don't verify; `sslaccept=strict` verifies), but `prefer` no longer falls back to plaintext. `verify-ca` and `verify-full` verify the certificate, which Prisma 6 didn't.
  - `channel_binding=prefer` (the default) and `disable` map to pg's `enableChannelBinding`. pg can't insist on channel binding, so `require` (in Neon's URLs by default) uses it when offered and verifies the certificate instead: `sslmode=prefer` or `require` becomes `verify-full`, and `require` with no TLS or with `sslaccept=accept_invalid_certs` is refused (decision record 0013).
  - `schema` goes to the adapter and the search_path; `connection_limit`, `connect_timeout`, `pool_timeout`, `socket_timeout` and the connection lifetimes go to the pool. pg-pool has one timeout for connecting and for waiting on a busy pool; it gets the longer of `connect_timeout` (default 5 s) and `pool_timeout` (default 10 s).
  - It refuses `sslidentity`, `sslpassword`, `sslcert` without `sslkey`, and certificate files it can't read. It also refuses any parameter Prisma 6 didn't read (`statement_timeout`, `lock_timeout`, `port`…), since node-postgres would apply it, and a parameter given twice. The TLS files `sslrootcert`, `sslcert` and `sslkey` are allowed and take effect.
- **The server queries the database before it listens** (`waitForDatabase()`): it retries every 2 s for up to 30 s, and stops at once on a TLS or authentication error, so a bad URL fails the deploy instead of every request. `bun run release` runs the same check (`src/scripts/check-database.ts`) before migrating; see Deploying.
- **`$connect()` opens no connection** with a driver adapter. To check the database is reachable, run a query (``$queryRaw`SELECT 1` ``).
- **`prisma.config.ts`** gives the CLI the schema, the migrations folder and the database URL (`DIRECT_DATABASE_URL`, else `DATABASE_URL`). The schema's `datasource` block has no URL.
- **`.env`**: Prisma no longer loads it. Bun loads it for `bun run src/...`; `prisma.config.ts` (CLI) and `vitest.config.ts` (tests, which run on Node) load it with `process.loadEnvFile`. Variables already set win.
- `prisma migrate dev` and `prisma db push` no longer run `prisma generate`; the `db:migrate` and `db:push` scripts do it after them.

After changing `schema.graphql`, run `bun run codegen`. After changing `schema.prisma`, run `bun run db:generate` (and `bun run db:migrate` if schema changed).

## Deploying

`.github/workflows/deploy-backend.yml` runs `flyctl deploy` on each push to `main` that touches `backend/`, and when run by hand on `main`. CI's Docker check runs `bun run release` in the built image before it starts the server. `fly.toml` makes that deploy safe to fail (decision record 0014):

- **`release_command = "bun run release"`** runs once, on a temporary machine with the new image and the app's secrets, before any machine is updated. It runs `src/scripts/check-database.ts` (the one script `.dockerignore` lets into the image), which builds the server's Prisma client from `DATABASE_URL` and queries the database, then `prisma migrate deploy`. If either fails, the deploy stops and every machine stays on the old release. `bun run start` only starts the server; it no longer migrates.
- **`strategy = "canary"`** updates one existing machine alone, starts it and waits for its `/health` check before it updates the other, so a release that can't start stops the deploy with one machine still on the old release. That is what the first deploy with it did (run 49136227613). flyctl also created a separate canary machine, as Fly's docs describe, but never started it and then tried to destroy it. That deploy passed every check, so it doesn't show what flyctl does with a machine that fails one.

Change a secret the server reads at startup, such as `DATABASE_URL`, with `fly secrets set --stage`, then run the Deploy Backend workflow on `main` (`gh workflow run deploy-backend.yml --ref main`). It builds and deploys `main` as merged, so the release command and the canary check the new value before any machine gets it. Don't run `fly deploy` from a checkout for this: it ships that working tree, unmerged changes included. A plain `fly secrets set` starts a deploy of its own, and Fly doesn't document whether that one runs them.

## Source Structure

```
src/
├── __generated__/graphql.ts   — Generated GraphQL types (do not edit)
├── __generated__/prisma/      — Generated Prisma client (do not edit; see Prisma)
├── index.ts                   — Server entry point
├── context.ts                 — GraphQL context (auth, Prisma client)
├── pubsub.ts                  — Pub/Sub for subscriptions, and the change topics
├── changes.ts                 — writeChanges: a write, its webhook deliveries and change feed events in the same transaction, then pubsub
├── change-feed/               — The change feed: events recorded by changes.ts (record.ts), read after a cursor and pruned (read.ts), streamed across instances for decisions (decision-stream.ts)
├── api/v1/                    — Public API for other services, authenticated with API keys (see docs/api.md)
├── attachments/               — Private file storage, the accepted types (attachment-types.json, the one list, read by file-types.ts; web keeps a checked copy), upload lifecycle and PUT or GET /attachments/:id
├── auth/                      — JWT, password hashing, token ops, API keys (api-key.ts), sign-in attempt limits (sign-in-limiter.ts)
├── db/                        — Prisma client on the pg driver adapter (client.ts, create-prisma-client.ts); task number allocation (task-number.ts)
├── notifications/            — Notification emails: queue and batching sender (notification-email.ts), Resend client (mailer.ts)
├── mcp/
│   ├── server.ts              — Remote MCP endpoint (`/mcp`, Streamable HTTP, OAuth or JWT auth)
│   ├── tools/                 — MCP tools; mirror web/src/shared/hooks/mcp-tools/, task-replies.ts byte for byte (see docs/mcp.md)
│   └── tools.manifest.json    — Tool definitions both packages' tests check against
├── oauth/                     — OAuth 2.1 authorization server for `/mcp` (see docs/mcp.md)
├── outgoing-webhooks/         — Webhooks Orca calls: event queue (events.ts, written by changes.ts), sender (sender.ts), signing, URL checks, HTTP transport
├── schema/
│   ├── schema.graphql         — SDL schema definition (source of truth)
│   ├── index.ts               — Schema composition
│   ├── scalars.ts             — Custom scalars (DateTime)
│   ├── auth.ts                — Auth resolvers
│   ├── api-key.ts             — API key management (workspace owners)
│   ├── task-attachment.ts     — Task.attachments, taskAttachment, taskAttachmentContent, and the content and kind helpers project and message files share (base64 for every file, text for text, untrusted notice for every file that isn't an image)
│   ├── task.ts                — Task CRUD
│   ├── task-graph.ts          — taskGraph query: a task, its linked tasks and its sub-tasks, one query per edge source per hop; a new kind of link is a new EdgeSource
│   ├── sub-task.ts            — Task.parent/subTasks, parent checks and audit (sub-tasks are Task.parentId)
│   ├── project.ts             — Project CRUD
│   ├── initiative.ts          — Initiative CRUD
│   ├── label.ts               — Label CRUD
│   ├── pull-request.ts        — PR resolvers
│   ├── membership.ts          — Workspace membership
│   ├── notification-settings.ts — The signed-in user's notification settings
│   ├── webhook.ts             — Webhook registration (outgoing webhooks; see docs/webhooks.md)
│   ├── change-feed.ts         — Query.changes: the change feed (docs/changes.md)
│   └── workspace.ts           — Workspace resolvers
├── scripts/                   — Seed and backfill scripts; check-database.ts (the release command's database check)
├── test-support/              — Helpers for unit tests (a mocked Prisma client's $transaction)
└── webhooks/                  — Incoming GitHub webhook handlers; PR task link (pr-task-link.ts) and its page (task-link-page.ts)
```

## Testing

- **Framework**: Vitest
- **Pattern**: `*.test.ts` co-located next to source files
- **Run**: `bun run test`
- **Mocks**: Vitest clears every mock's calls before each test, so don't clear mocks in hooks, neither `vi.clearAllMocks()` nor `mockClear()` on one mock. Clearing keeps return values, implementations and `*Once` queues, so they carry over to later tests unless you reset them (`mockReset()`) or set them again. `vi.restoreAllMocks()` only restores `vi.spyOn` spies; it no longer resets `vi.fn()` mocks. A mock that code calls with `new` needs a `function` or `class` implementation (`vi.fn(function () { return {...}; })`); an arrow function throws "is not a constructor"
- The OAuth browser test in `src/index.test.ts` drives Chrome through `playwright-core` (`channel: 'chrome'`, or `CHROME_PATH`). It is skipped locally when Chrome can't start, and fails in CI.

## Sign-in attempt limits

`auth/sign-in-limiter.ts` counts failed sign-ins in memory over a 15-minute window: 10 per email and 30 per client IP (per /64 for IPv6). Once either limit is reached, `login`, `register` (wrong invite code, per IP) and the OAuth authorize form refuse further attempts with code `RATE_LIMITED` until the window ends. A successful sign-in clears that email's count. Password sign-ins go through `signInWithPassword`, which checks, counts and clears in one place; a new password sign-in path should call it too. It counts each attempt before the password check and takes the count back on success, so concurrent requests can't all slip past the limit. The client IP comes from Fly's `Fly-Client-IP` header, so the per-IP limit applies only behind Fly. Counts live in process memory: they reset on restart and are kept per machine.

## Notification emails

Orca emails a person when work waits on them (decision records 0009 and 0010). Each event queues a `NotificationEmail` row naming one task or one decision (a check constraint allows exactly one):

- `createTask` and `updateTask` queue one for the new assignee.
- `createDecision`, `updateDecision` when the decider changes, and `reopenDecision` queue one for the decider.

A person doing this to themselves in the app queues none. A write through the remote MCP server (`context.viaAgent`) does, even when the agent is signed in as that person, because they didn't see it happen. The local MCP server in the desktop app signs in with the app's own token, so its writes count as the person's.

A sender in `index.ts` runs every 30 seconds. A user's rows wait until none has arrived for two minutes, or the oldest has waited ten, so a burst, such as an agent raising several decisions, arrives as one email. The sender then takes all that user's rows in a short transaction (a Postgres advisory lock keeps two machines from taking the same rows) and marks them processed. After the transaction it sends one plain-text email listing every decision still open and theirs to answer, then every task still assigned to them and not done, cancelled or archived. A failed send puts the rows back with a retry delay that doubles each time, from one minute, up to 5 tries. If the process stops during a round, the emails that round hadn't sent yet are lost rather than sent twice. Each send carries an `Idempotency-Key` built from its rows and content, so when a send Resend had accepted times out and is retried, Resend drops the copy. Processed rows are deleted after a week. Users turn emails off with `Query.notificationSettings` / `updateNotificationSettings` (web settings, Notifications tab).

Emails go through Resend. They're on only when `RESEND_API_KEY` (a key with sending access only, limited to the sending domain) and `EMAIL_FROM` (an address on a domain verified in Resend, such as `Orca <orca@mail.example.com>`) are both set. `ORCA_APP_URL`, the web app's address, links each decision and task to its page there, such as `ORCA_APP_URL/orca/decisions/ORCA-D3` (the paths `toPath` in `web/src/renderer/navigation/routes.ts` makes). Without them the server runs as before, queues nothing, and `notificationSettings.emailAvailable` is false.

## Outgoing webhooks

Members register webhooks (`schema/webhook.ts`, the `*_webhook` MCP tools) so agents hear about changes instead of polling ([decision 0022](../docs/decisions/0022-outgoing-webhooks.md), [docs/webhooks.md](../docs/webhooks.md)). Every write that announces a change goes through `writeChanges` or `writeChange` (`changes.ts`), never `pubsub.publish` (ESLint refuses `.publish(` anywhere else). It runs the write in a transaction, and `emit` records each changed row. Before the transaction commits, `enqueueChanges` (`outgoing-webhooks/events.ts`) inserts an `OutgoingWebhookDelivery` row with the exact JSON body for every enabled webhook in the workspace that wants the event and whose creator is still a member, so a committed change always has its deliveries (an outbox). It locks those webhooks `FOR KEY SHARE` first, so one deleted meanwhile is skipped instead of failing the write on the foreign key. After the commit it publishes each change to `pubsub` for live subscriptions and wakes the sender. A failed transaction announces nothing, and a failure to queue fails the write. Unit tests with a mocked Prisma client need `$transaction` (`test-support/transactions.ts`); with webhooks off (`setWebhookConfig(null)`, the default) nothing is queued. A new event that should reach webhooks needs a `ChangeTopics` topic (`pubsub.ts`), a `WebhookEventType` value (Prisma and GraphQL), a wire name in `WIRE_EVENT_NAMES` and an entry in `TOPIC_EVENTS`.

`outgoing-webhooks/sender.ts` runs every 5 seconds and when a change commits with rows queued. Each round takes up to 4 due rows from each of the 25 webhooks with the oldest due rows and sends them all at once. One round claims at a time, and the next starts as soon as the last one has claimed, while its sends run. A round skips webhooks that are still being sent to, frees each webhook as soon as its own sends finish and starts another round for it, so slow receivers hold up only their own deliveries until more than 100 webhooks on a machine are slow at once. A round that sent anything starts another. It claims rows by pushing `nextAttemptAt` past a two-minute lease (`updateManyAndReturn` re-checks each row under its lock, so two machines never send one attempt), signs each to the Standard Webhooks spec and posts it through `transport.ts`. The transport allows https only, follows no redirects, gives up after 10 seconds and refuses to connect when the host resolves to any private or reserved address (`url-policy.ts`), so a webhook can't reach Fly's private network. A failure retries after 10 s, 30 s, 2 min, 10 min, 30 min, 2 h and 6 h (±10%), then fails. A webhook is disabled when its receiver answers 410, or when a delivery is given up 3 days after the first one was (`failingSince`) with no success since. One whose creator has left the workspace gets no new events, and is disabled if a delivery queued before they left comes up. Delivery rows are deleted after a week.

Webhooks are on only when `WEBHOOK_SIGNING_KEY` (32 characters or more) is set. Each webhook's secret is an HMAC of the key, its id and its `secretVersion`, so no secret is stored; rotating bumps the version and signs with both for 24 hours. A short key turns webhooks off rather than stopping the server. `WEBHOOK_ALLOW_PRIVATE_URLS=true` allows http and private addresses for tests and local development, and is ignored in production.

## Change feed

`Query.changes` and the `list_changes` MCP tool list a workspace's changes after a cursor, so an agent or script can poll in one request instead of re-reading what it watches ([decision 0024](../docs/decisions/0024-change-feed.md), [docs/changes.md](../docs/changes.md)). `writeChanges` records every change it announces, as its transaction's last step (`change-feed/record.ts`): it bumps the workspace's `ChangeFeedHead.seq` and inserts one `ChangeEvent` per change with that number, the same data a webhook gets and the task, project and decision it is about. The head row stays locked until the transaction commits, so a workspace's events become visible in seq order with no gaps, and a reader that reads the head first and then the events up to it can never skip one that commits later. Nothing is locked after the head, so it can't take part in a deadlock: keep `recordChanges` last in `writeChanges`. Creating a head checks its foreign key, which locks the `Workspace` row, so workspaces get their head when they are created (`createWorkspace`, `register`; the migration made one for every workspace that existed) and `bumpHead` takes that lock before it creates a missing one. Events are recorded whether or not webhooks are on. They are deleted after a week, a run from each workspace's oldest at a time, hourly from `index.ts`, so the events kept never have a gap and a cursor that fell behind them shows `missedEvents`. Unit tests with a mocked Prisma client get mocks for the models recording uses from `withTransactions` or `withChangeFeed` (`test-support/transactions.ts`).

## PR task links

Each open PR linked to a task starts with a block that links to the task:

```
<!-- orca-task-link -->
**Orca task:** [ORCA-42](https://orca-api.fly.dev/tasks/ORCA-42)
<!-- /orca-task-link -->
```

`webhooks/pr-task-link.ts` adds it, moves it back to the top, replaces a stale one and removes it on unlink. It runs after `pull_request` `opened`, `edited`, `reopened` and `synchronize` events for any linked PR (including ones linked by hand) and after the `linkPullRequest` and `unlinkPullRequest` mutations, which need `PUBLIC_URL`. It finds its block by the markers and by its own link line, so a half-deleted block leaves no duplicate; the rest of the body is kept as it was, including examples of the block inside code blocks. Orca's own edit fires `pull_request.edited`, which finds the body already right from the payload and makes no GitHub request, so it can't loop. As a second guard, one process rewrites a PR at most 5 times in 10 minutes. Before writing, it reads the body from GitHub, so it keeps edits made since the webhook was sent. GitHub has no conditional write for PR bodies, so an edit saved between that read and the write is lost. A failed sync is tried once more 30 seconds later; after that, the PR's next event tries again. Closed PRs are left alone. After a webhook the sync runs once the delivery is answered, so its GitHub calls don't hold the delivery open; failures are logged and never fail the webhook.

Writing the body needs the GitHub App's **Pull requests: Read and write** permission; without it the write gets a 403 and a log line says so.

GitHub only makes http(s) links clickable, so the link points at `GET /tasks/:displayId` (`webhooks/task-link-page.ts`). That page needs no sign-in, looks nothing up and shows only the ID. It offers `orca://task/ID` for the desktop app and, when `ORCA_APP_URL` is set (the setting emails use too), `ORCA_APP_URL/?task=ID` for the web app. The server logs at startup whether web app links are on. It never picks one itself: a "Remember my choice" tick saves the reader's pick in that browser's `localStorage`, later visits open it (the web app after a 1.5 second pause, which any key or pointer press cancels, so "Choose again" can clear it) ([decision 0025](../docs/decisions/0025-task-link-choice.md)). Both apps sign in and check access as usual (`web/src/renderer/hooks/useTaskLinks.ts`).

## Schema Workflow

When adding/modifying a GraphQL feature:

1. Edit `prisma/schema.prisma` if DB changes needed
2. Run `bun run db:migrate` to create migration
3. Edit `src/schema/schema.graphql` for API changes
4. Run `bun run codegen` to regenerate types
5. Implement/update resolvers in `src/schema/`
6. Run `bun run validate` before pushing
