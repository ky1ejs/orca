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

Use **Attach images** on a project, task, comment or decision answer. Upload to the parent directly or submit the message to save its images. Reopening a decision keeps the images on the corresponding earlier answer.

1. Authenticate to GraphQL. Call `prepareAttachmentUpload(targetType, targetId, filename, mimeType, byteSize)` once per file. Select `uploadId uploadUrl method requiredHeaders { contentType } expiresAt`. Supply the parent ID and a basename. PNG and JPEG are accepted up to 10 MiB each.
2. PUT the file itself to the returned URL within ten minutes with the returned Content-Type. Send its exact Content-Length. Never forward Orca credentials. See the [agent walkthrough](mcp.md#private-images).
3. For `PROJECT` or `TASK`, call `finalizeAttachmentUpload(uploadId)`. Select `id filename mimeType byteSize createdAt targetType targetId reference`. Concurrent retries return the same attachment while the upload record exists. For an atomic task batch use `attachUploadedImages(taskId, uploadIds)`.
4. For `TASK_COMMENT`, `PROJECT_COMMENT` or `DECISION_COMMENT`, pass `uploadIds` with the matching parent in `addComment`. For `DECISION_ANSWER`, the current decider supplies them to `answerDecision` with `ifUpdatedAt` set to the decision’s `updatedAt` from before the upload. If the decision changed, read it again and reconfirm the answer. These submissions and task batches accept five distinct IDs and 30 MiB total. Failed transactions leave the uploads available until expiry. Retry an unchanged task batch or comment with the same IDs after a lost response. A committed retry returns the original result while the tickets exist. After expiry check the parent before removing and reselecting files.

`Project.attachments` lists metadata and stable authenticated references. Link the selected image from a project description using Markdown. Use `projectAttachmentContent(id)` for inline images up to 5 MiB or `attachmentDownloadUrl(id)` for an original. A signed download grants its holder access for ten minutes and rechecks the issuing user's workspace access on each GET. Members can call `deleteAttachment(id)` for project and task files. Comment and answer history stays immutable.

### Deployment and cleanup

Apply the Prisma migration with `bunx prisma migrate deploy` from backend, regenerate clients and roll out the server and clients together. This removes the old GraphQL Base64 upload mutation and image inputs. Existing objects, IDs and authenticated GETs remain valid. The public multipart intake still needs its 54 MiB request limit.

Set `PUBLIC_URL` to the externally reachable API origin and configure `JWT_SECRET`. Local development uses `ATTACHMENT_STORAGE_DIR=./.attachments` and defaults to localhost on PORT (4000). Production uses a private Tigris bucket with BUCKET_NAME, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and optionally AWS_REGION. Grant the backend read, write and delete access to pending/ and attachments/. Keep pending/ private. Set a one-day expiration rule on pending/ as a fallback for late PUTs. Never expire attachments/ this way.

Allow browser PUT preflights for Content-Type on the bucket. Include the actual web origin and the Electron renderer origin (typically null for file URLs). For example, adapt this S3 CORS rule to the deployed origins.

```json
{"CORSRules":[{"AllowedOrigins":["https://app.example.org","null"],"AllowedMethods":["PUT"],"AllowedHeaders":["Content-Type"],"MaxAgeSeconds":300}]}
```

Build web and desktop with `VITE_ATTACHMENT_ORIGIN` set to the exact HTTPS storage origin if different from the default Tigris wildcard. Redact query strings in proxy and storage access logs. Treat all signed URLs as secrets.

Finalization verifies workspace, user, parent, size, type and signature, then writes a snapshot under a fresh private key. Tigris can accept an oversized staging object, but Orca checks response headers before buffering and refuses finalization. The five-minute sweep removes staging objects and tickets one hour after expiry and unclaimed copies after one hour. Database triggers enqueue deleted files, including cascades, for the same sweep. Archiving retains the parent and its history.

## Task attachments

A task can have image attachments (PNG or JPEG), such as screenshots from a bug report, and one plain-text attachment, such as the app's log. The task page shows up to five thumbnails. Additional images, including images in comments and decision answers, appear as buttons with filenames and sizes. Opening a button downloads the original and closing the viewer releases it. The page lists a text file by name and size with a Download button, apart from the images, and never shows its content. The desktop app saves the file through a save dialog; the web app downloads it. Only the public API adds a text file: image uploads in the app and signed uploads (`prepareAttachmentUpload`, and MCP's `prepare_attachment_upload`) take PNG and JPEG only.

- **Download:** `GET /attachments/:id` with a session JWT returns the file to members of the task's workspace. Anyone else gets 404, the same as for a missing attachment. API keys and OAuth tokens are refused. A signed URL from `attachmentDownloadUrl(id)` or MCP's `get_attachment_download_url` also downloads a task attachment, a text file included, with the same headers below and without the untrusted notice. Images are served inline; a text file is served as `text/plain; charset=utf-8` with `Content-Disposition: attachment`, so a browser saves it rather than showing it. Every response has `X-Content-Type-Options: nosniff`.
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
