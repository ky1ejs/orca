# Orca

[**Download the latest release**](https://github.com/ky1ejs/orca/releases/latest)

![Orca Home showing decisions and work across projects](./docs/orca-screenshot.png)

## What is Orca?

Orca is a work management app for supervising agent work. Home puts decisions,
to-dos, work in progress, quiet projects and recent completions in one view.
Projects and tasks keep outcomes, status, relationships and pull requests
together, while desktop Orca also manages local agent terminals and Git worktrees.

## Why is Orca?

### The problem

Paralellizing your work across multiple AI agents in multiple terminal tabs, tools and web apps doesn't scale.

You lose track of what each agent is doing, which ones need input, and how their work maps to you projects and the bigger picture.

Existing project management tools (e.g. Linear, Jira, Asana) are the natural home of context and metadata for what work is being carried out by whom, but they can't show you a live view of both your local agents and your background agents.

Orca aims to solve this problem in one common interface so you can see where best to direct your attention while agents do thy bidding.

### Orca's approach

**Local and background agents are first class member of the tool**<br>
Orca treats agent sessions as first-class objects tied to tasks and offer a integrated terminal experience for managing local agents. Every session has a status, a terminal, and a place in your project hierarchy.

**Automate the admin of project management**<br>
Orca injects context into both local and background agents sessions so that agents can:

- report progress
- create relationships and add to context in the wider work
- break bigger chunks of work into smaller tasks that in turn can be assigned to agents and monitored

## Features

1. **Home**: See decisions that need an answer, actionable work, moving and quiet projects, and recent completions across workspaces.
2. **Projects & Tasks**: Organize work with outcomes, checks, statuses, relationships, comments, attachments and linked pull requests.
3. **Decision queue**: Review decisions in order of how much active work they block, then continue to the next decision.
4. **Agent Terminal Integration**: Launch Claude Code agents from tasks, with live output in a tabbed terminal view, status indicators and output replay.
5. **PTY Daemon**: Agent processes run in a separate daemon that survives Electron restarts.
6. **GitHub PR Integration**: Orca links tasks to GitHub pull requests, syncs status and provides quick access to code reviews. Agents can read pull request context for related work.
7. **Agent status tracking**: Orca detects when agents need input or are working, and surfaces their status in the UI and dock badge. Agents can report progress and create related projects and tasks.
8. **Orca CLI, MCP and API**: Agents can access project context and update it as they work, including creating related projects and tasks.

## Desktop App

- macOS Electron app with auto-updates (checks on launch, then every 4 hours)
- Onboarding wizard for new users (one workspace, no projects; skippable): Welcome, Create Project, Create Task, Open Terminal
- Diagnostics export (ZIP with system info, daemon logs, main process logs)
- Keyboard shortcuts with context-aware disabling (disabled when terminal is focused)

## Web App

The renderer also builds as a static site, so you can use Orca from a phone or any browser: Home, decisions, tasks, projects, initiatives and workspace settings. Terminals, worktrees and the local daemon stay desktop-only.

- `cd web && bun run build:web` builds it into `web/dist/web/`. `VITE_BACKEND_URL` picks the API (default `https://orca-api.fly.dev`).
- `cd web && bun run dev:web` serves it locally on port 5174, using `web/.env` like the desktop dev build.
- `.github/workflows/deploy-web-app.yml` deploys it to Cloudflare Workers (static assets, `web/wrangler.json`) on pushes to `main` that touch the renderer. It needs the repository variable `ORCA_WEB_HOSTNAME` (the hostname to serve on, in a zone on the same Cloudflare account) and the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Without `ORCA_WEB_HOSTNAME` the job skips.
- The browser keeps its sign-in token in `localStorage`. Signing out removes it from that browser, but the token itself stays valid until it expires 30 days after sign-in, as in the desktop app: the backend can't revoke one.

## Development Pre-requisites

- **[Bun](https://bun.sh/)** -- JavaScript runtime and package manager. Use the version in `.bun-version`; `scripts/setup` warns if yours differs
- **[Node.js](https://nodejs.org/)** -- the version in `.node-version`. Prisma, Vite, electron-builder and the native-module rebuild run on it
- **[Docker](https://www.docker.com/)** -- for running Postgres
- **[Claude Code](https://docs.anthropic.com/en/docs/claude-code)** -- the AI agent that Orca orchestrates (must be on your PATH)

## Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/ky1ejs/orca.git
```

```bash
cd orca
```

### 2. Start Postgres

```bash
docker compose up -d
```

### 3. Configure the backend

```bash
cp backend/.env.example backend/.env
```

### 4. Install dependencies and generate code

`scripts/setup` installs both packages from their lockfiles, generates the Prisma client and GraphQL types, and rebuilds the web app's native modules for Electron. Pass `backend` or `web` to set up one package.

```bash
scripts/setup
```

### 5. Set up the database

```bash
cd backend && bunx prisma migrate deploy
```

Optionally, create or reset the default dev user (`dev@orca.local` / `dev-password`). Worktrees run this automatically via `.orca/bootstrap`.

```bash
cd backend && bun run seed:dev
```

### 6. Start the app

Run each in its own terminal.

```bash
cd backend && bun run dev
```

```bash
cd web && bun run dev
```

## Testing

### For browser testing (without Electron)

If you want to test the UI in a regular browser via the Vite dev server:

1. Run `bun run dev` in `web/` — its `predev` hook seeds the dev user and writes `web/.env` (`VITE_BACKEND_URL` + `VITE_AUTH_TOKEN`) automatically.
2. Open `http://localhost:5173` in your browser — you'll be authenticated as the dev user.

## Architecture

### Overview

```
+-------------------------------------+
|       Electron Client (web/)        |
|                                     |
|  React + xterm.js                   |
|  Project/Task navigation            |
|  Agent terminal viewer (tabbed)     |
+----------+--------------------------+
           | IPC
           v
+-------------------------------------+
|     PTY Daemon (~/.orca/)           |
|                                     |
|  node-pty (agent processes)         |
|  SQLite (terminal sessions)         |
|  Claude Code hook server            |
+----------+--------------------------+
           |
           | GraphQL + SSE
           v
+-------------------------------------+
|       Bun Backend (backend/)        |
|                                     |
|  graphql-yoga + Prisma + Postgres   |
|  Projects, tasks, collaboration     |
+-------------------------------------+
```

**Split-state design:** The server holds shared collaborative data (projects, tasks, workspaces). The client holds local agent state (terminal sessions, PIDs, output buffers) in a daemon process. Agent processes run locally -- their runtime state never leaves your machine.

### PTY Daemon

Agent processes run in a separate daemon that survives Electron restarts (e.g. during auto-updates):

```
[Renderer] <--IPC--> [Electron Main] <--Unix Socket--> [Daemon]
```

- Communicates over NDJSON on a Unix domain socket (`~/.orca/daemon.sock`)
- Owns all PTY processes (node-pty) and a local SQLite database (`~/.orca/orca.db`)
- **Startup sweep:** Detects orphaned sessions (RUNNING/STARTING status but PID dead) and marks them as ERROR
- **Periodic PID sweep:** Background monitor checks tracked PIDs and reaps dead sessions
- **Graceful shutdown:** On app close, sends SIGTERM to all managed PTY processes
- **Idle timeout:** 5-minute safety net shuts down the daemon if no clients are connected and no sessions are active

### Worktrees & Agent Isolation

Each agent session runs in its own [git worktree](https://git-scm.com/docs/git-worktree), giving it an isolated working directory, port, and database. The daemon creates worktrees on agent launch and runs a repo-provided bootstrap hook to set up resources. See **[Worktrees & Bootstrapping](docs/worktrees.md)** for the full reference on lifecycle, hook setup, environment variables, and deterministic resource isolation.

### MCP

Agents reach Orca data through MCP. The desktop app serves a local MCP server to the agents it launches, and the backend serves a remote one at `/mcp` for any other MCP client. To connect Claude, add `https://orca-api.fly.dev/mcp` as a custom connector and sign in with your Orca account. See **[MCP servers](docs/mcp.md)** for tools, auth, and setup.

## Tech Stack

| Layer     | Technology                       |
| --------- | -------------------------------- |
| Runtime   | Bun                              |
| Server DB | Postgres                         |
| Client DB | SQLite (better-sqlite3)          |
| ORM       | Prisma                           |
| API       | GraphQL (graphql-yoga)           |
| Client    | Electron + React (electron-vite) |
| Terminal  | xterm.js + node-pty              |
| Styling   | Tailwind CSS                     |

## Development

### Scripts

Three scripts in `scripts/` run the same steps locally and in CI. Each takes `backend`, `web`, or nothing for both.

| Command         | Description                                                          |
| --------------- | -------------------------------------------------------------------- |
| `scripts/setup` | Install from the lockfiles and generate code                         |
| `scripts/build` | Typecheck the backend; build the Electron and browser apps           |
| `scripts/test`  | Apply migrations, then lint, format check, knip, typecheck and tests |

`scripts/test` needs Postgres running and `DATABASE_URL` set (from `backend/.env` locally).

Each package also has its own scripts (`bun run lint`, `bun run test` and so on in `backend/` or `web/`). `docker compose up -d` and `docker compose down` start and stop Postgres.

### Web package scripts

| Command                       | Description                          |
| ----------------------------- | ------------------------------------ |
| `cd web && bun run dev`       | Start Electron client only           |
| `cd web && bun run build`     | Build the Electron app               |
| `cd web && bun run build:mac` | Build macOS distribution (DMG + zip) |
| `cd web && bun run dev:web`   | Serve the browser build locally      |
| `cd web && bun run build:web` | Build the browser app (`dist/web/`)  |

### Running checks

```bash
scripts/test
```

## Building for Distribution

### macOS

```bash
cd web
bun run build:mac
```

This produces a DMG and zip in `web/dist-electron/`. The build uses electron-builder with:

- macOS DMG installer with drag-to-Applications
- Universal binary support (arm64 + x64)
- Hardened runtime for macOS security requirements

### Sharing with testers

1. Build the app: `cd web && bun run build:mac`
2. Share the `.dmg` file from `web/dist-electron/`
3. Testers need Docker running with `docker compose up -d` from the repo root
4. Testers need the backend running: `cd backend && bun run dev`
5. The auth token is generated automatically on first backend run

## Project Structure

```
orca/
├── backend/     # Bun server -- GraphQL API, Prisma, Postgres, GraphQL schema
├── web/         # Electron + React client -- terminals, local state
│   └── src/
│       ├── daemon/     # PTY daemon -- session management, SQLite, hook server
│       ├── main/       # Electron main process -- IPC relay, auth, auto-updates
│       ├── renderer/   # React UI -- projects, tasks, terminals
│       ├── shared/     # Electron-independent modules shared by daemon and main
│       └── preload/    # Preload scripts exposing window.orca API
└── docs/        # Implementation plans
```

## Status

Active development. The core workflow is functional: create workspaces and projects, manage tasks, launch Claude Code agents, and monitor their output in real time. Currently used for self-validation, expanding to a small group of teammates for feedback.

## License

Not yet determined.
