# 0002: Two independent packages, no workspaces

- **Date:** recorded 2026-12-12; in place since the first implementation.
- **Status:** accepted

## Context

The repo has a Bun server (`@orca/backend`) and an Electron app (`@orca/web`). They share only the GraphQL schema file.

## Decision

Each package has its own `package.json`, `bun.lock` and `bun install`. There is no root workspace. The web package reads the schema from `../backend/src/schema/schema.graphql` for codegen.

## Reason

The packages run on different runtimes (Bun on the server; Electron's Node, with native modules rebuilt for it, on the client), deploy separately and rarely change together. Separate installs keep native module rebuilds and the server's Docker image independent of each other.

## Would reopen it

Code, not just the schema, that both packages need to share.
