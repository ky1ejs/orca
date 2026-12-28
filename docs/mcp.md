# MCP servers

Orca exposes its tools to agents through two MCP servers. They share most tools but run in different places.

|               | Local (desktop app)                                    | Remote (backend)                        |
| ------------- | ------------------------------------------------------ | --------------------------------------- |
| URL           | `http://127.0.0.1:<hook-port>/mcp`                     | `https://<backend-host>/mcp`            |
| Runs in       | The PTY daemon's hook server (`web/src/shared/hooks/`) | The Bun backend (`backend/src/mcp/`)    |
| Auth          | The desktop app's stored JWT                           | OAuth sign-in, or a static bearer token |
| Configured by | Orca, automatically, for agents it launches            | You, in any MCP client                  |

Use the local server for agents Orca launches on your machine. Use the remote server for anything else: agents on another machine, cloud sessions, or any MCP client that cannot reach the desktop app.

## Private files

After deploying the backend, reconnect remote clients and refresh `tools/list`. For local MCP, update the desktop build and restart the PTY daemon before reconnecting. Refresh any tool allowlists. The manifest checks both transports.

Agent A calls `get_project({id})`, measures its local file with `wc -c < design.png` and calls `prepare_attachment_upload` with the project ID and actual size, for example:

```json
{"targetType":"PROJECT","targetId":"project-id","filename":"design.png","byteSize":1347092}
```

The tool takes every [accepted type](api.md#attachment-types): PNG, JPEG, GIF and WebP images and PDFs up to 10 MiB, and text files (`.txt`, `.log`, `.md`, `.csv`, `.json`) up to 2 MiB. Orca takes the type from the filename's extension and returns it in `requiredHeaders`; a `mimeType` argument is ignored.

Use the returned uploadUrl privately as UPLOAD_URL and follow requiredHeaders. Only the PUT and optional original download require separate outbound HTTP from the agent environment. The PUT goes to the Orca API, which stages the file in its configured storage. For production hosted MCP, allow `orca-api.kylejs.dev` for the signed PUT and GET requests. The MCP connection itself continues to use its existing URL. MCP-only clients can discover and read files up to 5 MiB over their existing connection.

```sh
curl --fail-with-body --request PUT --header "Content-Type: image/png" --upload-file ./design.png "$UPLOAD_URL"
```

Call `finalize_attachment_upload({uploadId})` after success; Orca checks the bytes against the type then. Use `update_project` with descriptionAppend containing, for example, `Primary design [Focus composer](REFERENCE)`. Substitute the stable reference. A description opens only images: link other files by their reference if you like, and the app downloads them. Never paste signed URLs into descriptions or logs. Use TASK for task files. Before staging a DECISION_ANSWER, call `get_decision` and keep its `updatedAt` for `answer_decision.ifUpdatedAt`. For comments and answers supply uploadIds (up to 5 images and 3 other files, 30 MiB in all) directly to add_comment or answer_decision as described in the [API guide](api.md#file-uploads-in-orca).

Agent B calls `get_project({id})`, matches the reference in the description to an attachment ID and calls `get_project_attachment({attachmentId})`: an image comes back as an image, a text file as text in pages, and a PDF as an embedded file, each file that isn't an image after a notice that it is untrusted input. Task files use get_task_attachment. Both inline tools accept up to 5 MiB. For larger files or original bytes call `get_attachment_download_url({attachmentId})` and use its downloadUrl within ten minutes. The GET goes to Orca.

```sh
curl --fail --output received.png "$DOWNLOAD_URL"
sha256sum received.png
```

Use `delete_attachment({attachmentId})` only for intentional removal. To verify the workflow, run `bun src/scripts/check-attachments.ts` from backend against a disposable local filesystem instance with matching localhost DATABASE_URL, PUBLIC_URL and JWT_SECRET. It creates temporary synthetic accounts and a workspace in the test database, removes them on exit and checks native content, SHA-256 equality, concurrent finalization, access revocation, comments, answers and deletion.

## Tools

Both servers expose the workspace, initiative, project, task, label, member, task-link, decision, comment, webhook, change feed and `get_docs` tools. `get_task_attachment` and `get_project_attachment` return a task's or project's attachment: an image as an image, a text file (`.txt`, `.log`, `.md`, `.csv`, `.json`) as text in pages of up to 80,000 bytes, the end of the file by default, and a PDF as an embedded file. The content of a file that isn't an image is untrusted input, and the tools say so (see [docs/api.md](api.md#task-attachments)).

The local server also has tools that need the desktop app:

- `get_current_task` and `update_task_status` resolve the task from the agent's terminal session (`X-Orca-Session-Id`).
- `get_logs` and `get_perf_logs` read the daemon and main-process log files.

Workspace and label management:

- `create_workspace`, `update_workspace` and `delete_workspace` manage workspaces. `delete_workspace` takes the workspace's current slug as `confirmSlug`, and the `deleteWorkspace` mutation deletes nothing if it does not match. A deleted workspace is soft-deleted: its initiatives, projects, tasks and labels become unreachable, and no tool or API restores it.
- `invite_workspace_member`, `remove_workspace_member`, `update_workspace_member_role`, `list_workspace_invitations` and `cancel_workspace_invitation` manage members. They need the owner role, except leaving a workspace with `remove_workspace_member` and your own user ID. `list_my_invitations` and `respond_to_invitation` handle invitations sent to you.
- `create_project` and `update_project` take an ordered `doneWhen` list of objects with `text` and `met`. An update replaces the list. Pass `[]` to clear it. A project with checks is working towards an outcome. Clearing the list makes it a list of tasks. Marking every check met leaves the project’s completion date as it was. Check edits appear in activity and emit `PROJECT_CHANGED` events.
- `create_project`, `update_project` and `get_project` support project `metadata` with the same merge and removal rules as task metadata. Pass `ifUpdatedAt` from `create_project` or `get_project` to guard an update. Use `full: true` on `update_project` for the entire metadata set.
- `delete_task`, `delete_project` and `delete_initiative` archive the item: it drops out of lists and searches, and nothing restores it. Archiving a project keeps its tasks, archiving an initiative keeps its projects, and archiving a task keeps its sub-tasks as top-level tasks.
- `update_project` with `done: true` marks a project done and `done: false` makes it active again. A done project folds into the done section of project lists and stays searchable, with `completedAt` set. Its tasks don't change ([decision 0027](decisions/0027-done-projects.md)).
- `create_label`, `update_label` and `delete_label` manage labels. Any member can use them. Deleting a label removes it from its tasks and keeps the tasks.
- `create_task` and `update_task` set labels with `labelIds`. `list_tasks` and `search_tasks` take `labelIds` and return only tasks that have every one of those labels.

Sub-tasks:

- A task has at most one parent, in the same workspace. `create_task` takes `parentId` to make the new task a sub-task. `update_task` moves a task under another with `parentId`, or makes it top-level again with `parentId: null`. A task can't be its own parent or move under one of its own sub-tasks, and an archived task can't be a parent.
- `get_task` returns the task's `parent` and its `subTasks`, and `list_tasks` returns each task's `parentId`.
- `list_sub_tasks` returns a task's parent and its sub-tasks, nested to `depth` levels (1 to 5, default 1).

Comments, appends and guarded updates (see [decision 0016](decisions/0016-comments.md)):

- `add_comment` adds a comment to one task, project or decision (`taskId`, `projectId` or `decisionId`, which also takes a display ID), with an optional `authorLabel` such as `[loop]` and an optional plain-text `headline` of up to 120 characters on one line. Comments can't be edited or deleted. `list_comments` returns a subject's comments newest first, `limit` of them (default 50, up to 200), and only those after `since` when given. Each listed comment includes `headline`, which is `null` if the comment has no headline. Adding a comment doesn't change the subject's `updatedAt`. `get_decision` returns the decision's newest 50 comments.
- `update_task` and `update_project` take `descriptionAppend`, which adds text to the end of the description on a new line without resending it. It can't be combined with `description`.
- They also take `ifUpdatedAt`, the `updatedAt` from when you read the item. If the item has changed since, the update fails with a `CONFLICT` error and changes nothing; read it again and retry. Both tools return the new `updatedAt`.
- A task has `metadata`, a set of string keys and values. `update_task` merges `metadata` key by key: keys not named are kept, a null value removes a key, and numbers are kept as text. `get_task` and `list_tasks` return it, and `list_tasks` filters on `metadataKey`, or `metadataKey` and `metadataValue`.
- `list_tasks` and `search_tasks` return each task's `updatedAt` and the numbers of its linked pull requests. To keep a result small, pass `summary` to leave out descriptions, or `descriptionTail` to return only the last that many characters of each (`descriptionTail`, with the full `descriptionLength`). Each task comes with `changedAt`: its `updatedAt`, or when a pull request was last linked to or unlinked from it if that is later. `updatedSince` keeps only tasks whose `changedAt` is after that time, such as the latest `changedAt` of your last read. A comment doesn't count as a change. A PR link doesn't move `updatedAt`, so it doesn't make an `ifUpdatedAt` update fail ([decision 0017](decisions/0017-lean-reads.md)).

Lean replies (see [decision 0023](decisions/0023-lean-mcp-replies.md)):

- `update_task`, `update_project` and `update_initiative` return the item's `id` (and a task's `displayId` and `isExternal`), the new `updatedAt` and only the parts the call changed. A changed description comes back as `descriptionLength`, and `metadata` as just the keys the call named (`null` for a removed key). `full: true` returns the whole item. `create_task` returns the new task with its `updatedAt`, and its description as `descriptionLength`.
- `get_task` returns the whole task unless asked for less: `fields` names the parts (`title`, `description`, `status`, `isBlocked`, `priority`, `project`, `assignee`, `labels`, `pullRequests`, `relationships`, `blockingDecisions`, `parent`, `subTasks`, `attachments`, `metadata`, `createdAt`), `summary` is every part but the description, and `descriptionTail` works with either. `id`, `displayId`, `isExternal` and `updatedAt` always come back.
- `get_project` takes `summary` and `descriptionTail` for its tasks, and returns each task as `list_tasks` does. With `summary`, the list tools and `get_project` don't ask GraphQL for descriptions at all.
- Every tool replies with compact JSON. The selections and reply shapes are in `task-replies.ts`, the same file in both servers; the web test fails if the copies differ.

Decisions:

- A decision is a question that waits on one workspace member, its decider. It records who asked it (`askerType` PERSON, AGENT or BOT, with `askerName` for an agent or bot), the options (keys A, B, C in order), an optional recommendation, and the tasks and projects that wait on the answer. Its display ID is the workspace slug, `-D` and its number, such as `ORCA-D3`; every tool that takes a decision `id` also takes the display ID.
- `create_decision` files one. Pass project IDs in `blockedProjectIds` for projects in the same workspace. On the MCP servers `askerType` defaults to AGENT; the GraphQL `createDecision` mutation defaults to PERSON. Pass an optional title of up to 80 Unicode code points and a kind of `CHOOSE`, `APPROVE`, `DO` or `CHECK`. Decision replies use the question when the title is unset. An unset kind is returned as null and counts as `CHOOSE`.
- `list_decisions` lists a workspace's decisions, or, without `workspaceId`, the decisions waiting on you in every workspace. `status` defaults to OPEN. It returns the newest 50, or `first` of them, up to 200; answered decisions come in the order they were answered. Narrow it with `kind` (`CHOOSE` also matches unset kinds), `askerName` (case-insensitive, matching an agent's or bot's name or the filer's name), `deciderId`, `blockedTaskId` (an ID or display ID), `blockedProjectId` (a project ID), `answeredSince` and `acknowledged`; with `answeredSince` or `acknowledged`, `status` defaults to ANSWERED, so `askerName` with `acknowledged: false` lists the answers to your own decisions that you haven't acted on yet. To page, pass the last decision's ID as `after`; it still works if that decision has since been answered, cancelled or handed to another decider. A decision that was reopened can't page the answered list, since it has no answer time.
- `get_decisions` checks up to 50 decisions at once and returns each one's `id`, `displayId`, title, kind, status, chosen option, answer, `noneOfTheOptions`, `answeredAt` and `acknowledgedAt`. A decision that can't be found comes back as `{ id, error }` in its place.
- `answer_decision` records the answer. Only the decider's account can answer. A decision with options takes a chosen option key, with words as a note if wanted, or `noneOfTheOptions` with words; an answer in words alone is refused there, so the asker never has to guess which option it means. An open question takes words.
- `acknowledge_decision` marks an answered decision's answer as read. Only the account that filed it can. The decision shows `acknowledgedAt` and `acknowledgedBy`, so the decider sees the answer was picked up. Reopening clears it. Decisions answered before acknowledgement existed start acknowledged.
- `update_decision` changes an open decision. Pass null for `title` or `kind` to clear it. Use `addBlockedProjectIds` and `removeBlockedProjectIds` to change the linked projects. New options clear the recommendation unless `recommendedOption` is given too, since keys follow the new order. Only the member who filed it or its decider can hand it to another decider. `cancel_decision` withdraws an open one. `reopen_decision` opens an answered or cancelled one again. Its answer moves to `earlierAnswers` (with who reopened it and when), which `get_decision` returns and the decision's page shows. To ask a follow-up, reopen it and change its question or background, or add a comment ([decision 0018](decisions/0018-decision-answers.md)).
- Task lists and `get_task` expose `isBlocked`. An unfinished, unarchived task is blocked while an incoming `BLOCKS` link has an unfinished, unarchived source or a linked decision is open. `DONE` and `CANCELLED` finish a task. This field is read-only and can change without changing the task’s `updatedAt`. Refresh the list after changes to dependencies or decisions.
- `get_task` returns `blockingDecisions`: the decisions that hold the task up, open ones first, each with its display ID, question, title, kind, status and decider. A task waits on a decision until the decision is answered or cancelled.
- `get_project` returns its `blockingDecisions`, open ones first, with the same fields as `get_task`. Decision details and lists show `blockedProjects`. Tasks in those projects keep their own blocking status. During a backend rollout, desktop MCP omits the new project-link fields from legacy replies if the old schema rejects them. Tools that explicitly use a project link input return that error.

Webhooks (see [docs/webhooks.md](webhooks.md) and [decision 0022](decisions/0022-outgoing-webhooks.md)):

- `create_webhook` registers an https URL to be called when events happen in a workspace: `TASK_CHANGED`, `TASK_DELETED`, `PROJECT_CHANGED`, `INITIATIVE_CHANGED`, `DECISION_CHANGED` and `COMMENT_ADDED`. It returns the webhook's `signingSecret` and sends a `webhook.ping` first. An agent that registers one doesn't need to poll with `updatedSince`.
- `get_webhook` returns a webhook, its secret (its creator only) and its recent deliveries with their status and last error; `payloads` adds each delivery's body. `list_webhooks` lists your webhooks in a workspace, or every member's for an owner.
- `update_webhook` changes the URL, events or description, and turns a webhook off or back on with `enabled`. `rotate_webhook_secret` gives it a new secret, with the old one still signing for 24 hours. `ping_webhook` sends a test event. `delete_webhook` removes it; its creator or a workspace owner can.
- `get_docs` with topic `webhooks` explains how to verify a request.

Change feed (see [docs/changes.md](changes.md) and [decision 0024](decisions/0024-change-feed.md)):

- `list_changes` returns a workspace's changes after a cursor, oldest first, filtered by event type, tasks, projects and decisions (display IDs work), with the next cursor, `hasMore` and `missedEvents`. Called without `after`, it returns the current cursor. It suits an agent checking once what changed since it last looked; to wait for a change, a script polls the GraphQL `changes` query, and `get_docs` with topic `changes` shows how.

The remote server has no session, so pass task IDs explicitly. On both servers, `create_task` takes an optional `sourceTaskId` (a task UUID in the same workspace) and adds a `CREATED_FROM` link to it. The tool returns an error if that task is missing or in another workspace. When `sourceTaskId` is omitted, the local server links to the session's task instead.

## Connecting to the remote server

The server URL is `https://orca-api.fly.dev/mcp`. Add it to your MCP client and sign in with your Orca email and password when the client opens the Orca page.

**Claude (web, desktop, iOS and Android):** go to **Customize → Connectors → + Add → Add custom connector**. Paste the URL. If Claude asks how to register, choose **Automatic registration**: Orca supports Dynamic Client Registration, not Claude's published client identity. Claude opens the Orca sign-in page; choose **Allow**. A connector added on web or desktop is also available in the mobile apps.

**Claude Code:**

```bash
claude mcp add --transport http orca https://orca-api.fly.dev/mcp
```

Then run `/mcp` in a session, pick `orca` and choose **Authenticate**. Claude Code opens the sign-in page in your browser.

Other clients that implement the MCP authorization spec work the same way: they find the sign-in flow from the URL alone.

### Static bearer token

Clients that cannot do OAuth can send a session JWT from `login` in an `Authorization: Bearer <token>` header instead. These tokens expire after 30 days.

```bash
curl -s https://orca-api.fly.dev/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"mutation { login(email: \"you@example.com\", password: \"...\") { token } }"}'
```

For local development the backend runs on `http://localhost:4000`, and `web/.env` already holds a dev token in `VITE_AUTH_TOKEN`.

## How sign-in works

The backend is its own OAuth 2.1 authorization server (`backend/src/oauth/`), following the MCP authorization spec.

1. An unauthenticated request to `/mcp` gets a 401 whose `WWW-Authenticate` header points to `/.well-known/oauth-protected-resource/mcp` (RFC 9728).
2. That document names the backend as the authorization server. Its metadata is at `/.well-known/oauth-authorization-server` (RFC 8414).
3. The client registers itself at `/oauth/register` (Dynamic Client Registration, RFC 7591). All clients are public: they prove themselves with PKCE, not a secret.
4. The client opens `/oauth/authorize` in a browser. The user signs in with their Orca email and password and chooses **Allow**. Anyone can register a client and choose its name, so the page names the app by the host it returns to (or "an app on this computer" for loopback) and shows the self-declared name only as a claim.
5. The backend redirects to the client with a single-use code. The client exchanges it at `/oauth/token` with its PKCE verifier.

Tokens:

| Token              | Lifetime             | Stored as        | Notes                                                                                                                                                                                                          |
| ------------------ | -------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorization code | 10 minutes           | SHA-256 hash     | Deleted when used.                                                                                                                                                                                             |
| Access token       | 1 hour               | Not stored (JWT) | Audience is the `/mcp` URL. `/graphql` and WebSockets reject it.                                                                                                                                               |
| Refresh token      | 90 days from sign-in | SHA-256 hash     | Rotates on every use; the new token keeps the original expiry. A rotated token still works for 30 seconds, for retries and concurrent refreshes. After that, reusing it revokes every token from that sign-in. |

Redirect URIs must be HTTPS or `http://localhost` / `127.0.0.1`. Loopback redirects may use any port, because native clients pick a free port when they start.

The backend builds its URLs and token audiences from `PUBLIC_URL` (set in `fly.toml`). The server refuses to start in production without it. Outside production it falls back to the request's `Host` and `X-Forwarded-Proto`, which callers control, so that fallback is only for local development and tests.

Expired codes and refresh tokens, and registered clients that never completed a sign-in within 24 hours, are deleted at startup and then hourly.

## How the endpoint works

`/mcp` speaks MCP Streamable HTTP in stateless mode: every `POST` builds a fresh MCP server, answers with JSON, and keeps nothing between requests. `GET` and `DELETE` return 405, so there is no server-initiated SSE stream. `OPTIONS` answers CORS preflight, so browser-based clients can connect.

The endpoint rejects JSON-RPC batch arrays (MCP 2025-06-18 removed batching) and bodies over 4 MiB.

Tools do not call the backend over the network. They run through one shared in-process graphql-yoga instance, and each operation gets a fresh context bound to the caller's user ID. That gives them the same resolvers, validation and error masking as `/graphql`. The context also sets `viaAgent`, so assigning a task or filing a decision through `/mcp` emails the assignee or decider even when the agent is signed in as that person (see "Notification emails" in `backend/AGENTS.md`). The desktop app's local MCP server uses the app's own token, so the tasks it assigns and the decisions it files for the signed-in user send them no email. An agent loop that runs inside the desktop app reaches its decider by email only through `/mcp`. Unexpected resolver errors are masked for the client and logged on the server. The instance has no `useAuth` plugin: the endpoint has already rejected unauthenticated requests before any tool runs.

## Limitations

- No way to see or revoke connected apps yet. Orca has no password change flow; resetting a password with `bun run seed` does not revoke OAuth tokens. Deleting the user cuts off `/mcp` access at once, because each request checks that the user still exists.
- No scopes. A connected app can do anything the user can do in Orca.
- No rate limit on `/mcp`, `/oauth/register` or the sign-in form. Each request is one tool call, but a client can send requests as fast as it likes.
- The GraphQL-backed tool definitions exist in both `web/src/shared/hooks/mcp-tools/` and `backend/src/mcp/tools/`. Change both when you change a tool.

## Keeping the two copies in sync

`backend/src/mcp/tools.manifest.json` records the name, description and input schema of every remote tool. Two tests check it:

- `backend/src/mcp/server.test.ts` fails if the remote server's tools differ from the manifest.
- `web/src/shared/hooks/mcp-tools.test.ts` fails if a local copy of a remote tool differs from the manifest.

After changing a tool in both places, regenerate the manifest:

```bash
cd backend && UPDATE_MCP_MANIFEST=1 bunx vitest run src/mcp && bunx prettier --write src/mcp/tools.manifest.json
```

Each package renders its tools' input schemas to JSON Schema with its own `zod`, through the MCP SDK, so both `package.json` files pin the same `zod` version. A `zod` release can change how a schema renders without changing what it accepts (4.5 renders a nullable string as `"type": ["string", "null"]` rather than `anyOf`). The web test compares the JSON Schema the web's `zod` renders with the manifest, which the backend's `zod` wrote, so the two packages must be on one `zod` version. If only the web moves, the web test fails; if only the backend moves, `server.test.ts` fails, and once the manifest is regenerated the web test fails instead. Move `zod` in both packages in one pull request and regenerate the manifest. Dependabot's `zod` group (`.github/dependabot.yml`) uses `group-by: dependency-name`, so a release arrives as one pull request that moves both packages. `scripts/engineering/check-zod-pins.sh` fails CI whenever `backend/bun.lock` and `web/bun.lock` resolve different `zod` versions, so a pull request that moves only one package can't merge.

The manifest covers definitions, not behavior. Tool handler bodies can still drift. `backend/src/mcp/tools/queries.test.ts` and the `GraphQL documents` test in `web/src/shared/hooks/mcp-tools.test.ts` run every remote tool on each server and fail if a GraphQL document it sends does not validate against `schema.graphql`. The web document sweep uses the real MCP client over the SDK’s in-memory transport and captures GraphQL requests at a local HTTP backend. Other web MCP tests exercise the streamable HTTP transport.
