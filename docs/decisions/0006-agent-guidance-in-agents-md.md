# 0006: Agent guidance in AGENTS.md

- **Date:** 2026-12-12
- **Status:** accepted

## Context

Orca is built by more than one kind of agent. Claude Code reads `CLAUDE.md` and ignores `AGENTS.md` when a `CLAUDE.md` exists; most other agents read `AGENTS.md`.

## Decision

The guidance lives in `AGENTS.md` at the root, in `backend/` and in `web/`, written for any agent: no tool names that only one agent has. Each `CLAUDE.md` holds only `@AGENTS.md`, which imports it. Decisions go in this folder, not in `AGENTS.md`, so the guidance stays short.

## Reason

One copy that every agent reads can't drift, and guidance tied to one agent's tools misleads the others.

## Would reopen it

An agent Orca relies on that reads neither file.
