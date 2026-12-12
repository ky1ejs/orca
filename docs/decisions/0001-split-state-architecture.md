# 0001: Split state between server and client

- **Date:** recorded 2026-12-12; in place since the first implementation (`specs/initial-implementation/`).
- **Status:** accepted

## Context

Orca holds two kinds of data. Workspaces, projects, tasks and pull request links are shared by everyone in a workspace. Terminal sessions, process IDs and output buffers belong to the agents running on one person's machine.

## Decision

The server (`backend/`, Bun + GraphQL + Prisma + Postgres) holds only the shared state. The desktop client (`web/`, Electron) keeps agent and terminal state locally in SQLite, with PTYs owned by a daemon that outlives the Electron window.

## Reason

Local agent state changes many times a second and means nothing to other users, so sending it through the server would add load and latency for no one's benefit. Keeping it local also lets agents keep running while the app restarts or the network drops.

## Would reopen it

Remote agents whose sessions need to be visible to teammates, or a need to resume a session on another machine.
