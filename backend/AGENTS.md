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
# PUBLIC_URL: origin used in OAuth metadata. Required when NODE_ENV=production;
# optional locally (defaults to the request's host)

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

| Command                 | Description                                               |
| ----------------------- | --------------------------------------------------------- |
| `bun run dev`           | Start dev server with watch mode                          |
| `bun run lint`          | ESLint check                                              |
| `bun run lint:fix`      | ESLint auto-fix                                           |
| `bun run format`        | Prettier format                                           |
| `bun run format:check`  | Prettier check                                            |
| `bun run typecheck`     | TypeScript check (`tsc --noEmit`)                         |
| `bun run test`          | Run tests (`vitest run`)                                  |
| `bun run knip`          | Dead code detection                                       |
| `bun run validate`      | All checks: lint + format:check + knip + typecheck + test |
| `bun run codegen`       | Generate GraphQL TypeScript types                         |
| `bun run db:generate`   | Generate Prisma client                                    |
| `bun run db:migrate`    | Create/run Prisma migrations                              |
| `bun run db:push`       | Push schema to DB without migration                       |
| `bun run seed`          | Create/update a user (`--email`, `--name`, `--password`)  |
| `bun run seed:dev`      | Create default dev user                                   |
| `bun run dev-bootstrap` | Seed dev user + (re)mint JWT + write web/.env             |

## Code Generation

Two codegen steps, both must be run after schema changes:

1. **Prisma** (`bun run db:generate`) — generates `@prisma/client` types from `prisma/schema.prisma`
2. **GraphQL** (`bun run codegen`) — generates `src/__generated__/graphql.ts` from `src/schema/schema.graphql` using `codegen.ts` config. Maps Prisma models to GraphQL types.

After changing `schema.graphql`, run `bun run codegen`. After changing `schema.prisma`, run `bun run db:generate` (and `bun run db:migrate` if schema changed).

## Source Structure

```
src/
├── __generated__/graphql.ts   — Generated GraphQL types (do not edit)
├── index.ts                   — Server entry point
├── context.ts                 — GraphQL context (auth, Prisma client)
├── pubsub.ts                  — Pub/Sub for subscriptions
├── api/v1/                    — Public API for other services, authenticated with API keys (see docs/api.md)
├── attachments/               — Task attachment storage (S3 or a local folder) and GET /attachments/:id
├── auth/                      — JWT, password hashing, token ops, API keys (api-key.ts), sign-in attempt limits (sign-in-limiter.ts)
├── db/                        — Prisma client init; task number allocation (task-number.ts)
├── mcp/
│   ├── server.ts              — Remote MCP endpoint (`/mcp`, Streamable HTTP, OAuth or JWT auth)
│   ├── tools/                 — MCP tools; mirror web/src/shared/hooks/mcp-tools/ (see docs/mcp.md)
│   └── tools.manifest.json    — Tool definitions both packages' tests check against
├── oauth/                     — OAuth 2.1 authorization server for `/mcp` (see docs/mcp.md)
├── schema/
│   ├── schema.graphql         — SDL schema definition (source of truth)
│   ├── index.ts               — Schema composition
│   ├── scalars.ts             — Custom scalars (DateTime)
│   ├── auth.ts                — Auth resolvers
│   ├── api-key.ts             — API key management (workspace owners)
│   ├── task-attachment.ts     — Task.attachments, taskAttachment, contentBase64
│   ├── task.ts                — Task CRUD
│   ├── task-graph.ts          — taskGraph query: a task, its linked tasks and its sub-tasks, one query per edge source per hop; a new kind of link is a new EdgeSource
│   ├── sub-task.ts            — Task.parent/subTasks, parent checks and audit (sub-tasks are Task.parentId)
│   ├── project.ts             — Project CRUD
│   ├── initiative.ts          — Initiative CRUD
│   ├── label.ts               — Label CRUD
│   ├── pull-request.ts        — PR resolvers
│   ├── membership.ts          — Workspace membership
│   └── workspace.ts           — Workspace resolvers
├── scripts/                   — Seed and backfill scripts
└── webhooks/                  — GitHub webhook handlers; PR task link (pr-task-link.ts) and its page (task-link-page.ts)
```

## Testing

- **Framework**: Vitest
- **Pattern**: `*.test.ts` co-located next to source files
- **Run**: `bun run test`
- The OAuth browser test in `src/index.test.ts` drives Chrome through `playwright-core` (`channel: 'chrome'`, or `CHROME_PATH`). It is skipped locally when Chrome can't start, and fails in CI.

## Sign-in attempt limits

`auth/sign-in-limiter.ts` counts failed sign-ins in memory over a 15-minute window: 10 per email and 30 per client IP (per /64 for IPv6). Once either limit is reached, `login`, `register` (wrong invite code, per IP) and the OAuth authorize form refuse further attempts with code `RATE_LIMITED` until the window ends. A successful sign-in clears that email's count. Password sign-ins go through `signInWithPassword`, which checks, counts and clears in one place; a new password sign-in path should call it too. It counts each attempt before the password check and takes the count back on success, so concurrent requests can't all slip past the limit. The client IP comes from Fly's `Fly-Client-IP` header, so the per-IP limit applies only behind Fly. Counts live in process memory: they reset on restart and are kept per machine.

## PR task links

Each open PR linked to a task starts with a block that links to the task:

```
<!-- orca-task-link -->
**Orca task:** [ORCA-42](https://orca-api.fly.dev/tasks/ORCA-42)
<!-- /orca-task-link -->
```

`webhooks/pr-task-link.ts` adds it, moves it back to the top, replaces a stale one and removes it on unlink. It runs after `pull_request` `opened`, `edited`, `reopened` and `synchronize` events for any linked PR (including ones linked by hand) and after the `linkPullRequest` and `unlinkPullRequest` mutations, which need `PUBLIC_URL`. It finds its block by the markers and by its own link line, so a half-deleted block leaves no duplicate; the rest of the body is kept as it was, including examples of the block inside code blocks. Orca's own edit fires `pull_request.edited`, which finds the body already right from the payload and makes no GitHub request, so it can't loop. As a second guard, one process rewrites a PR at most 5 times in 10 minutes. Before writing, it reads the body from GitHub, so it keeps edits made since the webhook was sent. GitHub has no conditional write for PR bodies, so an edit saved between that read and the write is lost. A failed sync is tried once more 30 seconds later; after that, the PR's next event tries again. Closed PRs are left alone. After a webhook the sync runs once the delivery is answered, so its GitHub calls don't hold the delivery open; failures are logged and never fail the webhook.

Writing the body needs the GitHub App's **Pull requests: Read and write** permission; without it the write gets a 403 and a log line says so.

GitHub only makes http(s) links clickable, so the link points at `GET /tasks/:displayId` (`webhooks/task-link-page.ts`). That page needs no sign-in, looks nothing up and shows only the ID. It offers `orca://task/ID` for the desktop app (opened straight away on a Mac) and, when `WEB_APP_URL` is set, `WEB_APP_URL/?task=ID` for the web app. Both apps sign in and check access as usual (`web/src/renderer/hooks/useTaskLinks.ts`).

## Schema Workflow

When adding/modifying a GraphQL feature:

1. Edit `prisma/schema.prisma` if DB changes needed
2. Run `bun run db:migrate` to create migration
3. Edit `src/schema/schema.graphql` for API changes
4. Run `bun run codegen` to regenerate types
5. Implement/update resolvers in `src/schema/`
6. Run `bun run validate` before pushing
