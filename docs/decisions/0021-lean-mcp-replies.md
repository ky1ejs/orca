# 0021: MCP writes return what changed, `get_task` takes fields, and tool replies are compact JSON

- **Date:** 2026-12-18
- **Status:** accepted

## Context

An agent pays for every character a tool returns, because the reply stays in its context and is read again on every later call. Over eight agent-loop runs ([#330](https://github.com/ky1ejs/orca/issues/330)), `update_task` returned the whole task after every write (about 6,700 characters a call, description included), and `get_task` had no way to ask for less (about 8,600). `update_project` also returned its whole description. [0017](0017-lean-reads.md) trimmed list reads the same way.

## Decision

- **Updates return what changed.** `update_task` returns `id`, `displayId`, `isExternal` and the new `updatedAt`, then only the parts the call gave: `title`, `status`, `priority`, `projectId`, `parentId`, `assignee`, `labels` (id and name), a new or appended description as `descriptionLength`, and `metadata` as just the keys the call named, `null` for one it removed. `update_project` and `update_initiative` do the same with `id` and `updatedAt`. `full: true` returns the whole item as before. `create_task` likewise returns its description as `descriptionLength`, and now returns `updatedAt`. The mutation asks GraphQL only for those parts, so the server resolves no more than it sends.
- **`get_task` takes `fields`, `summary` and `descriptionTail`.** `fields` names the parts to return (`title`, `description`, `status`, `priority`, `project`, `assignee`, `labels`, `pullRequests`, `relationships`, `blockingDecisions`, `parent`, `subTasks`, `attachments`, `metadata`, `createdAt`); `summary` is every part but the description; `descriptionTail` returns the last N characters as `descriptionTail` with `descriptionLength`, as the list tools do, and works with either. `id`, `displayId`, `isExternal` and `updatedAt` always come back. Without any of them it returns the whole task as before. Each name maps to a fixed GraphQL selection in `task-replies.ts`, so agents choose parts by name and never write GraphQL, and the selection is validated like any other tool document.
- **`get_project` takes `summary` and `descriptionTail` for its tasks,** which it now returns as `list_tasks` does, with `changedAt`.
- **Every tool replies with compact JSON.** Indentation added about a third to structured replies and carried nothing an agent reads.
- **With `summary`, the list tools and `get_project` don't ask GraphQL for descriptions,** rather than fetching them and dropping them.
- **The selections and reply shapes live in one file, `task-replies.ts`,** for `get_task`, the update tools and the task lists, copied byte for byte into both MCP servers; the web test fails if the copies differ.

## Reason

- The caller already has what it sent. Echoing a 6,000-character description back after appending one line is the largest single cost, and `descriptionLength` still lets it check the write.
- `updatedAt` comes back on every write so an agent can chain guarded updates (`ifUpdatedAt`, [0016](0016-comments.md)) without reading the task again.
- Named fields rather than raw GraphQL: an agent can't ask for a field that leaks across the API, mistype a selection, or depend on the schema's shape. The GraphQL schema doesn't change at all.
- `isExternal` is always selected, by `get_task` and the task writes, so the untrusted-input notice stays on an external task whatever the agent asks for ([docs/api.md](../api.md)).

## Compatibility

- **GraphQL is unchanged,** so the web and desktop apps and every GraphQL client keep working, and no client version has to be forced off.
- **The MCP update replies change shape.** An agent that read an unchanged field (say `title`) off an `update_task` reply now has to pass `full: true` or call `get_task`, and one that read `description` off a `create_task` reply already has the text it sent. MCP clients read tool descriptions each session, and the descriptions say what comes back. The local MCP server ships in the desktop app: an older app keeps its older tools, which still work against the unchanged GraphQL API.

## Would reopen it

Agents needing a reply shape these names can't express, such as nested pagination of sub-tasks or comments, or GraphQL clients wanting the same per-call trimming.
