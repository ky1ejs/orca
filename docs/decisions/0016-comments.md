# 0016: Notes go in comments, and descriptions take appends, guarded updates and task metadata

- **Date:** 2026-12-14
- **Status:** accepted

## Context

An agent loop used Orca as its tracker for a nine-hour run ([#321](https://github.com/ky1ejs/orca/issues/321)). With no comments, every note it kept went into a description: a task's log, its per-task state, and the project's round log. `update_task` and `update_project` replace the whole description, so one log line meant resending the whole text. The project's description reached 47,000 characters, each note cost 85k to 235k model tokens, and two writers on one description dropped each other's lines.

## Decision

- **Comments.** A `Comment` belongs to exactly one task, project or decision (a database check enforces it), with a body, an optional one-line plain-text `headline` of up to 120 characters, the account that wrote it and an optional `authorLabel` (such as `[loop]` or an agent's ID). Comments are append-only: no edit or delete. `addComment` adds one; each subject's `comments(first, since)` lists them newest first. Adding one publishes the subject's change event but leaves its `updatedAt` alone, so a guarded update isn't refused because someone commented. Project and decision pages list them oldest first with a box to add one. Task comments follow the display rule below. MCP tools: `add_comment`, `list_comments`.
- **Appends.** `descriptionAppend` on `updateTask` and `updateProject` adds text to the end of the description in one SQL statement, starting a new line when the description doesn't end with one, so concurrent appends all land.
- **Guarded updates.** `ifUpdatedAt` on the same mutations locks the row (`SELECT … FOR UPDATE`) and refuses the update with a `CONFLICT` error, carrying the current `updatedAt`, when the item changed since it was read.
- **Task metadata.** A task has a `metadata` JSON object of string values (a database check keeps it an object), set key by key through `updateTask(metadata: [{key, value}])`, where a null value removes a key. Up to 50 keys of up to 100 characters, values up to 2,000. `list_tasks` filters on a key, or a key and value.

### Task activity (ORCA-239)

ORCA-239 supersedes the display order for task comments. The task page puts the
composer above one newest-first Activity list containing comments, audit
events and linked pull requests. Agent comments with headlines open
individually, and “Show all comments” reveals unheaded agent updates.

## Reason

- The log is a conversation, not a document, so it belongs in comments; a description stays what the item is for.
- An append is the smallest change that stops resending the whole text, for clients that keep a log in a description anyway.
- A timestamp guard needs no new column and matches what every read already returns.
- Metadata keeps small state (owner, review round) out of the description, where it was being rewritten with everything else. Values are strings so a filter compares like with like; the MCP tool turns numbers into text.

## Would reopen it

A need to edit or delete comments (then a comment needs its own `updatedAt` and audit), threads or reactions on comments, metadata that needs types beyond text, or enough comments on one item that `first` up to 200 with `since` no longer pages through them.
