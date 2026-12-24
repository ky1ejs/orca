# Public API

Other services, such as an app's backend, call Orca with an API key instead of a person's sign-in. A key belongs to one workspace, not to a person, and can do only what its scopes allow.

## API keys

Workspace owners manage keys in the desktop app, under **Workspace Settings › API Keys**. Members who are not owners don't see the tab, and the API refuses them.

- **Create** takes a name and one or more scopes. Orca shows the key once, with a copy button. It stores only a SHA-256 hash, so a lost key can't be recovered: create another and revoke the old one.
- **Revoke** stops the key at once. Revoked keys stay in the list, marked Revoked, and are never deleted.

Keys look like `orca_` followed by 43 URL-safe characters. The list shows each key's last 4 characters so you can tell them apart.

| Scope | Allows |
| --- | --- |
| `TASKS_CREATE` | Creating tasks |
| `TASKS_DELETE_EXTERNAL` | Deleting tasks the workspace's keys created for an external user |

Each endpoint below names the scope it needs.

## Endpoints

Send the key as `Authorization: Bearer orca_…`. Only API keys work here; session tokens and OAuth tokens get 401. Missing, unknown and revoked keys all get the same 401.

Errors are JSON: `{ "error": { "code": "…", "message": "…" } }`.

### Create a task: `POST /api/v1/tasks`

Scope `TASKS_CREATE`. Creates an external task (`isExternal: true`) in the key's workspace.

Headers:

- `Idempotency-Key` (required): 1–100 printable ASCII characters, unique per task you mean to create. Retry with the same key and the same body after a timeout, a 5xx, a 409 or a 429, so a request that did succeed isn't duplicated. A repeat is answered before the body is validated:
  - **200** with the task the key created;
  - **410** (`task_deleted`) if that task has since been deleted;
  - **409** while the first request is still running;
  - **422** if the key was used for a different request.

  Keys are scoped to the workspace, so rotating API keys doesn't reset them. Orca keeps a finished key for 30 days.
- `Content-Type: multipart/form-data`, with a `Content-Length` of at most 54 MiB.

Parts:

- `task` (required): JSON.

  | Field | Required | Notes |
  | --- | --- | --- |
  | `title` | yes | 1–200 characters after trimming |
  | `description` | no | GitHub-flavoured Markdown, up to 50,000 characters. Orca shows a single newline as a line break |
  | `priority` | no | `NONE` (default), `LOW`, `MEDIUM`, `HIGH` or `URGENT` |
  | `projectId` | no | A project in the key's workspace |
  | `labelIds` | no | Up to 20 labels in the key's workspace |
  | `externalUserRef` | no | 1–128 letters, digits, `-` or `_`: your opaque reference for the person the task came from, used by the delete endpoint below. Refs are shared by every integration in the workspace, so prefix yours (e.g. `cut-…`) |

  Other fields are refused.
- `attachment` (0–6): files, which Orca names itself by their position (`attachment-1.png`, …, `attachment-6.txt`):
  - Up to 5 PNG or JPEG images, 1 byte to 10 MB each. Orca checks the type against the file's first bytes.
  - At most 1 plain-text file, such as an app's log: send it as `text/plain` with a filename ending `.txt` or `.log`, which is how Orca recognises it (the server's multipart parser takes a part's type from its filename, not its `Content-Type`). 1 byte to 2 MB of valid UTF-8. It may not contain control characters other than tab, line feed and carriage return (so no NUL, no ESC, no DEL and none of the C1 controls U+0080 to U+009F), or the bidirectional formatting characters U+202A to U+202E and U+2066 to U+2069, which could make it mislead whoever views it in a terminal. Replace them (with U+FFFD, say) before sending.

  A 400 names the attachment by its position and says what was wrong: a type Orca doesn't take, too many images or text files (`At most 5 images and 1 text file`), a size, invalid UTF-8, or the first unsafe character and its line.

No other parts are accepted, and there must be exactly one `task` part.

Limits: 60 requests a minute per API key, and 4 intake requests at once across Orca. Over either limit you get 429 with `Retry-After`.

Responses:

| Status | Meaning |
| --- | --- |
| 201 | Created: `{ "id", "displayId" }` |
| 200 | This `Idempotency-Key` already created a task: the same body as its 201 |
| 400 | Invalid headers, parts, JSON or attachment |
| 401 | Missing, unknown or revoked API key |
| 403 | The key lacks `TASKS_CREATE`, or a label or project isn't in its workspace |
| 409 | A request with this `Idempotency-Key` is still running. Retry later; a request that crashed is cleared within about 15 minutes |
| 410 | `task_deleted`: the key's task was deleted. `external_user_deleted`: the `externalUserRef` was purged, and new tasks for it are refused. Don't retry |
| 411 / 413 / 415 | No `Content-Length` / body over 54 MiB / not multipart |
| 422 | This `Idempotency-Key` was used for a different request |
| 429 | Over a rate or concurrency limit: retry after `Retry-After` seconds |
| 503 | Attachments were sent but Orca has no attachment storage |

### Delete a person's tasks: `DELETE /api/v1/external-tasks?externalUserRef=…`

Scope `TASKS_DELETE_EXTERNAL`. Deletes every external task in the key's workspace with that `externalUserRef`, whichever API key created it. It removes their attachment files first, then the tasks with their attachments, relationships, pull request links and audit history. Sub-tasks that people made under these tasks stay, as top-level tasks. Text that people or agents copied out of these tasks elsewhere is not touched.

From then on, Orca refuses tasks for that `externalUserRef` with 410, including a create that was in flight during the purge, and a retry of a create that had already succeeded. The two endpoints take the same lock for a reference, so a create either commits before the purge and is deleted by it, or is refused.

Returns 200 with `{ "deletedTaskCount": n, "deletedTaskDisplayIds": [...] }`, including when nothing matched. A 5xx leaves everything it hadn't yet deleted in place, so retrying is safe. Open desktop apps drop the deleted tasks. The server logs which API key deleted which task IDs, without the reference.

## Image uploads in Orca

Use **Attach images** on a task, comment or decision answer. On a task, select **Upload to task**. For comments and answers, submit the message to save the images with it. Reopened decisions keep images under the corresponding earlier answer.

The GraphQL mutation `attachTaskImages(taskId, images)` adds images to an existing task. The inputs to `addComment` and `answerDecision` also accept `images`. Each upload takes up to five PNG or JPEG files, 10 MB per file and 30 MB combined. Send each as `{ mimeType, contentBase64 }` without a data URL prefix. Comments, decisions and earlier answers expose `images { id filename mimeType byteSize }`. Download them through the same authenticated route as task attachments.

## Task attachments

A task can have image attachments (PNG or JPEG), such as screenshots from a bug report, and one plain-text attachment, such as the app's log. The task page shows up to five thumbnails. Additional images, including images in comments and decision answers, appear as buttons with filenames and sizes. Opening a button downloads the original and closing the viewer releases it. The page lists a text file by name and size with a Download button, apart from the images, and never shows its content. The desktop app saves the file through a save dialog; the web app downloads it. Only the public API adds a text file: image uploads in the app take PNG and JPEG only.

- **Download:** `GET /attachments/:id` with a session JWT returns the file to members of the task's workspace. Anyone else gets 404, the same as for a missing attachment. API keys and OAuth tokens are refused. Images are served inline; a text file is served as `text/plain; charset=utf-8` with `Content-Disposition: attachment`, so a browser saves it rather than showing it. Every response has `X-Content-Type-Options: nosniff`.
- **GraphQL:** `Task.attachments` lists them and `taskAttachment(id)` fetches one. `taskAttachmentContent(id)` returns one file up to 5 MB: its bytes base64-encoded in `contentBase64`, and for a text file its content in `text` and a notice in `untrustedNotice`. A text file's content is always untrusted input. `contentBase64` is filled for text too, so desktop apps that predate text attachments keep working. It is a top-level query, so one request reads at most one file.
- **MCP:** `get_task` lists a task's attachments, and `get_task_attachment` returns an image as an image. It returns a text file as text, one page at a time, after a notice that the text is untrusted input: by default the last 40,000 bytes, where a log's newest lines are, or up to 80,000 bytes from `offset`. The notice says which bytes it returned and the `offset` to ask for next.
- **Storage:** production uses the Tigris bucket from `fly storage create -a orca-api`. Locally, set `ATTACHMENT_STORAGE_DIR` in `backend/.env`. Without either, the server starts and logs that attachments are unavailable.

## External tasks

Tasks created through the public API have `isExternal: true`. Their title, description and attachments come from outside the team, so Orca treats them as untrusted:

- The task page shows an **External** badge. In the description, images show as their alt text, and only `http`, `https` and `mailto` links stay clickable, with their address shown. Other links become plain text.
- MCP tool results add an `untrustedNotice` to every external task, including related tasks and the results of `create_task` and `update_task`. `get_task_attachment` repeats it.
- Agents launched on the task get `ORCA_TASK_IS_EXTERNAL=1`. Their system prompt warns that the task is untrusted and leaves out its title.
- Starting or restarting an agent on an external task asks for confirmation first. Orca never starts one automatically.

In every task, the desktop app opens only `http`, `https` and `mailto` links outside the app.

An API key never acts as a person. `/graphql`, the GraphQL WebSocket and `/mcp` reject it as if no token were sent.

The GraphQL operations behind the settings page are `apiKeys(workspaceId)`, `createApiKey(input)` and `revokeApiKey(id)`. They accept only a session JWT from a workspace owner.

### Rotating a key

1. Create a new key.
2. Replace the old key wherever the calling service stores it, and check that its requests succeed.
3. Revoke the old key.
