# Decision records

One short file per settled choice: the context, the choice, the reason, the date and what would reopen it. Read this index, then open only the records that touch your task. A changed decision gets a new record that supersedes the old one; the old one stays, marked superseded.

To add one, copy the shape of an existing record, give it the next number, and add a line here.

| #                                               | Decision                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [0001](0001-split-state-architecture.md)        | Shared state lives on the server; agent and terminal state stays on the user's machine          |
| [0002](0002-independent-packages.md)            | `backend/` and `web/` are independent packages with their own installs, not Bun workspaces      |
| [0003](0003-schema-first-generated-code.md)     | The GraphQL schema is the source of truth, and generated code is never committed                |
| [0004](0004-release-on-merge.md)                | Every merge to `main` that touches `web/` releases the desktop app, with notes from PR titles   |
| [0005](0005-dependencies-pinned-by-lockfile.md) | Dependencies are pinned by `bun.lock` and frozen installs, not exact versions in `package.json` |
| [0006](0006-agent-guidance-in-agents-md.md)     | Agent guidance lives in `AGENTS.md`, written for any agent; `CLAUDE.md` files only import it    |
| [0007](0007-secrets-in-environments.md)         | Deploy and signing secrets live in GitHub environments that only `main` can use                 |
| [0008](0008-decisions-are-their-own-entity.md)  | Decisions are their own entity, answered only by their decider                                  |
| [0009](0009-notification-emails.md)             | Orca emails a person, at most once per batch, when a decision or task waits on them             |
| [0010](0010-notification-email-links.md)        | Notification emails link each decision and task to its page in the web app (supersedes 0009)    |
| [0011](0011-the-page-scrolls.md)                | The page itself scrolls in every layout, with the header, sidebar and terminal kept sticky      |
| [0012](0012-prisma-driver-adapter.md)           | Prisma reaches Postgres through node-postgres, with its client generated into `src/`            |
| [0013](0013-channel-binding-require.md)         | `channel_binding=require` is met with a verified certificate (supersedes part of 0012)          |
| [0014](0014-safe-backend-deploys.md)            | Backend deploys check the database in a release command and start with one canary machine       |
| [0015](0015-long-descriptions-collapse.md)      | Long descriptions on entity pages collapse behind Show more, not tabs                           |
| [0016](0016-comments.md)                        | Notes go in comments; descriptions take appends, guarded updates and task metadata              |
| [0017](0017-lean-reads.md)                      | Lean list reads; pull request links are tracked apart from `updatedAt`                          |
| [0018](0018-decision-answers.md)                | Answers name an option or none; askers acknowledge; reopening keeps (supersedes part of 0008)   |
| [0019](0019-ci-on-stacked-pull-requests.md)     | CI runs on every pull request, stacked ones included                                            |
| [0020](0020-re-approve-after-base-change.md)    | An admin's pull request is approved again when its base changes                                 |
| [0021](0021-release-age.md)                     | No release is taken until it has been out seven days, by Dependabot or by hand                  |
| [0022](0022-outgoing-webhooks.md)               | Outgoing webhooks: Standard Webhooks signatures, derived secrets, a Postgres delivery queue     |
| [0023](0023-lean-mcp-replies.md)                | MCP updates return what changed; `get_task` takes fields; tool replies are compact JSON         |
| [0024](0024-change-feed.md)                     | A change feed read after a cursor, numbered per workspace through a locked head row             |
| [0025](0025-task-link-choice.md)                | PR task links open the app or the web app by the reader's choice, remembered per browser        |
| [0026](0026-attachment-file-types.md)           | Attachments take images, text, Markdown, CSV, JSON and PDF everywhere; only images are rendered |
| [0027](0027-done-projects.md)                   | A project can be marked done, which folds it away in the sidebar and project lists only         |
| [0028](0028-proxy-signed-attachment-uploads.md) | Signed uploads go through the API so clients can allow only the Orca origin                     |
| [0029](0029-project-goals.md)                   | A project holds its outcome as Done when checks and its run state as metadata                   |
| [0030](0030-decisions-can-block-projects.md)    | A decision can block a project while its tasks keep their own blocking status                   |
| [0031](0031-decision-kinds-and-titles.md)       | Decisions have optional kinds and short titles, with legacy kinds left unset                    |
| [0032](0032-fathom-controls.md)                 | Shared controls use one component layer on Fathom                                               |
| [0033](0033-decision-queue-reading.md)        | Decision queue sorting, row context and independent desktop scrolling                        |
