# 0017: Lean list reads, and pull request links tracked apart from `updatedAt`

- **Date:** 2026-12-14
- **Status:** accepted

## Context

An agent loop reads Orca over MCP many times in a long run ([#322](https://github.com/ky1ejs/orca/issues/322)). `list_tasks` returned every description in full (one read came to over 100,000 characters), and decision lists had no filters or cursor, so a check for new answers carried every decision in the workspace.

## Decision

- **Trimming happens in the MCP tools.** `list_tasks` and `search_tasks` take `summary` (no descriptions), `descriptionTail` (the end of each) and `updatedSince`. GraphQL clients already choose their own fields, so the schema doesn't change for this.
- **Decision lists filter and page in the database.** `decisions` and `myDecisions` take a `DecisionFilter` (asker name, decider, answered since, blocked task by ID or display ID) and an `after` cursor. A cursor pages by its decision's sort values, so it keeps working after that decision is answered, cancelled or handed on. `decisionsByIds` and the `get_decisions` tool return several decisions in one call.
- **A pull request link sets `Task.pullRequestsChangedAt`, not `updatedAt`.** Linking or unlinking a PR, by hand or from GitHub, records the time there with a direct SQL update, since Prisma moves `updatedAt` on any update. The list tools return `changedAt`, the later of the two, and `updatedSince` compares against it.

## Reason

- A PR number is part of what a list returns, so a reader asking what changed has to see a new one.
- `updatedAt` is also the `ifUpdatedAt` guard from [0016](0016-comments.md). An agent that reads a task and then opens a PR for it would otherwise have its next guarded update refused for a change it made itself, the same reason comments leave `updatedAt` alone.

## Would reopen it

Other links that list reads return (relationships, sub-tasks) needing the same treatment, which would argue for one `changedAt` column kept by the database, or GraphQL clients wanting the same trimming.
