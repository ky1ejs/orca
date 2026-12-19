# Orca

This is the Orca monorepo. Orca is a work management tool for orchestrating AI agents (starting with Claude Code).

The main services/apps are the backend server (`backend/`) and the Electron desktop app (`web/`).

## Workflow

### Worktrees

You must NEVER make changes on main and must always be on a worktree. Orca creates worktrees automatically when you launch an agent on a task. The `.orca/bootstrap` script runs after worktree creation to set up isolated resources (port, database, dependencies).

### Simplify

When you've finished a coding pass, review your change for reuse and simplification (for example with a simplify skill, where your agent has one) and refactor before opening the PR. This keeps the codebase clean and maintainable.

### Keep documentation up to date

When making changes, always check for documentation that may need updating (e.g., README files, `AGENTS.md` files, `docs/`, inline docs, code comments). Update any documentation that is affected by your changes.

### Pre-PR checks

Before creating a PR, ensure that:

- All tests are passing
- Build passes
- Linting and formatting checks are passing

### End with a PR

When you've verified that all criteria of the plan have been completed and all tests are passing, create a pull request and share the link so the developer can review it.

### Validation

Run the validation/testing steps as per the instructions in the relevant `AGENTS.md` files to ensure your changes work as expected.

## Architecture

Split-state client/server architecture:

- **Server (`backend/`)**: Bun + GraphQL (graphql-yoga) + Prisma + Postgres — shared collaborative state (workspaces, projects, tasks)
- **Client (`web/`)**: Electron + React (via electron-vite) — local agent/terminal state in SQLite (better-sqlite3), PTY management (node-pty), terminal rendering (xterm.js)

The server holds data multiple users need. The client holds local-only data (terminal sessions, PIDs, output buffers).

## Monorepo Structure

Two independent packages, each with its own `bun install` (no workspaces):

- `@orca/backend` — Bun server
- `@orca/web` — Electron + React client

GraphQL schema lives in `backend/src/schema/schema.graphql` and is the source of truth. Both packages run `graphql-codegen` to generate types from it.

Never commit generated code. If it seems that the generated code is stale, you can just re-generate it using the commands specified by each package's `AGENTS.md`.

## Toolchain and scripts

- Node's version is pinned in `.node-version`; CI installs it with `actions/setup-node`.
- Bun's version is pinned in `.bun-version`. CI reads it, and `backend/Dockerfile` uses the same version by digest; `scripts/engineering/check-bun-pins.sh` fails CI if they drift. Change both in one PR.
- `scripts/setup`, `scripts/build` and `scripts/test` run the same steps locally and in CI. Each takes `backend`, `web` or nothing for both. Use them rather than repeating their steps, and change them rather than adding steps to a workflow.
- Install with `bun install --frozen-lockfile` (as `scripts/setup` does). `bun add` writes exact versions (`exact = true` in each package's `bunfig.toml`). Bun also refuses any release younger than seven days (`minimumReleaseAge` there), as Dependabot's cooldown does; a security fix that needs one sooner is exempted by hand (decision 0021).
- Each tsconfig names the packages whose global types it uses in `types` (`bun` for the backend, `node` for Electron's main, preload, shared and daemon code, `vite/client` for the renderer), because TypeScript 6 no longer loads every `@types` package. Add a package there when code starts using its globals, and declare it in that package's `package.json` so a hoisted copy doesn't decide its version. Web's `@types/node` matches the major of the Node that Electron bundles (24 for Electron 45): move it with Electron's major (Dependabot ignores its majors for this reason).
- Pin every GitHub Action to a full commit SHA with its tag in a comment, give each workflow `permissions: contents: read` and grant more per job. The `Engineering checks` workflow runs `scripts/engineering/`, which fails on an unpinned action or a Bun version that drifts.

## Auth

- JWT-based auth with per-user email/password accounts
- `JWT_SECRET` and `INVITE_CODE` env vars required in `backend/.env`
- Local dev: `.orca/bootstrap` auto-seeds the dev user (`dev@orca.local` / `dev-password`) and writes a fresh JWT into `web/.env`. `bun run dev` in `web/` re-runs this via a `predev` hook so tokens auto-heal.
- Electron stores JWT via `safeStorage`; browser dev reads `VITE_AUTH_TOKEN` from `web/.env`

## UI Validation in Browser

Unit tests run in jsdom, which has no layout or canvas, so a component can pass its tests and still render blank. When a change touches the UI, check it in a real browser before calling it done.

### Setup

1. Start the backend and web: `bun run dev` separately in `backend/` and `web/`. The web package's `predev` hook auto-seeds the dev user and (re)mints `VITE_AUTH_TOKEN` into `web/.env` if needed.
2. The Vite dev server runs on `http://localhost:5173`. `bun run dev:web` in `web/` serves the browser build alone on port 5174.

### Viewing the UI

Open the dev server with whatever browser tool your agent has (a browser extension, a built-in browser, or a Playwright script; `playwright-core` is already a backend dev dependency). Take screenshots, read the accessibility tree and interact with elements to check the change.

### What works in browser

- Layout, styling, and component rendering
- Navigation and interaction flows
- All GraphQL-driven data (projects, tasks, status)

### What doesn't work in browser

- Terminal rendering (xterm.js + node-pty)
- Local session state (SQLite via better-sqlite3)

These features require Electron's main process and cannot run in a plain browser.

## Rules

- Engineering rules: before you start a project, write or change code, add or upgrade a dependency, change CI, the build or a release, add or change a token or secret, add a platform service, or review a pull request, read the `engineering` skill's index and the areas your task touches. If that skill isn't installed, read https://raw.githubusercontent.com/ky1ejs/kstack/main/plugins/engineering/skills/engineering/SKILL.md and the area files beside it.
- Decisions: settled choices are recorded one per file in `docs/decisions/`. Read its `README.md` index and open the records that touch your task before you change something they cover. Record a new lasting choice there, not in this file.
