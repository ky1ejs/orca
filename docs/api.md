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
- `Content-Type: multipart/form-data`, with a `Content-Length` of at most 52 MiB: the attachments' 50 MiB and 2 MiB for the JSON and framing.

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
- `attachment` (0–8): files of the [accepted types](#attachment-types), up to 5 images and 3 other files, 50 MiB in all. Orca takes each file's type from its filename's extension (the part's `filename`), checks the bytes against it, and names the file itself by its position (`attachment-1.png`, …, `attachment-8.pdf`). The part's `Content-Type` is never read: the server's multipart parser types a part from its filename, not its header. Name text files with their extension, and replace any unsafe character in them (with U+FFFD, say) before sending.

  A 400 names the attachment by its position and says what was wrong: a name with no accepted extension, too many images or other files (`At most 5 images`, `At most 3 files that aren't images`), the total, a size, bytes that don't match the type (`Attachment 2 is not a valid PDF file`), invalid UTF-8, or a text file's first unsafe character and its line.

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
| 411 / 413 / 415 | No `Content-Length` / body over 52 MiB / not multipart |
| 422 | This `Idempotency-Key` was used for a different request |
| 429 | Over a rate or concurrency limit: retry after `Retry-After` seconds |
| 503 | Attachments were sent but Orca has no attachment storage |

### Delete a person's tasks: `DELETE /api/v1/external-tasks?externalUserRef=…`

Scope `TASKS_DELETE_EXTERNAL`. Deletes every external task in the key's workspace with that `externalUserRef`, whichever API key created it. It removes their attachment files first, then the tasks with their attachments, relationships, pull request links and audit history. Sub-tasks that people made under these tasks stay, as top-level tasks. Text that people or agents copied out of these tasks elsewhere is not touched.

From then on, Orca refuses tasks for that `externalUserRef` with 410, including a create that was in flight during the purge, and a retry of a create that had already succeeded. The two endpoints take the same lock for a reference, so a create either commits before the purge and is deleted by it, or is refused.

Returns 200 with `{ "deletedTaskCount": n, "deletedTaskDisplayIds": [...] }`, including when nothing matched. A 5xx leaves everything it hadn't yet deleted in place, so retrying is safe. Open desktop apps drop the deleted tasks. The server logs which API key deleted which task IDs, without the reference.

## Attachment types

One list, in `backend/src/attachments/attachment-types.json`, sets what every way of attaching takes: the public API, signed uploads for projects, tasks, comments and decision answers (in the app and over MCP), and the desktop app's pickers, whose copy its tests compare with the list.

| Kind | Types | Extensions | Each up to | Shown |
| --- | --- | --- | --- | --- |
| Image | PNG, JPEG, GIF, WebP | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` | 10 MiB | Inline, as a thumbnail or in the viewer |
| Text | Plain text, Markdown, CSV, JSON (`text/plain`, `text/markdown`, `text/csv`, `application/json`) | `.txt`, `.log`, `.md`, `.csv`, `.json` | 2 MiB | Never: downloaded as a file |
| PDF | `application/pdf` | `.pdf` | 10 MiB | Never: downloaded as a file |

- One upload (a task from the public API, a comment, an answer or a task batch) takes up to 5 images and 3 other files: 50 MiB in all from the public API, and 30 MiB in all through signed uploads (comments, answers, task batches and project files).
- The type comes from the filename's extension, compared without case, and never from a declared type. The bytes must match it: images and PDFs by their first bytes (PNG's signature, JPEG's `FF D8 FF`, `GIF87a` or `GIF89a`, `RIFF` … `WEBP`, `%PDF-`), text by being valid UTF-8 with no unsafe character. A mismatch is refused, saying which file and why.
- Unsafe characters are the C0 controls other than tab, line feed and carriage return (NUL and ESC among them), DEL, the C1 controls U+0080 to U+009F, and the bidirectional formatting characters U+202A to U+202E and U+2066 to U+2069, which could make a file mislead whoever views it in a terminal. A file with one is refused, never altered.
- SVG is not accepted, because it can carry script, and neither is HEIC, which browsers can't show. Nor is anything else, such as HTML.
- A file that isn't an image is untrusted input, whoever attached it: Orca never renders it, and returns its content to agents with a notice saying so.

## File uploads in Orca

Use **Attach files** on a project, task, comment or decision answer. Upload to the parent directly or submit the message to save its files. Reopening a decision keeps the files on the corresponding earlier answer.

1. Authenticate to GraphQL. Call `prepareAttachmentUpload(targetType, targetId, filename, byteSize)` once per file. Select `uploadId uploadUrl method requiredHeaders { contentType } expiresAt`. Supply the parent ID and a basename with one of the [accepted extensions](#attachment-types). Orca takes the type from the extension and refuses a name it doesn't take, or a size over that type's limit; the `mimeType` argument is ignored, and kept only for older clients.
2. PUT the file itself to the returned URL within ten minutes with the returned Content-Type, the type Orca chose. Send its exact Content-Length. Never forward Orca credentials. See the [agent walkthrough](mcp.md#private-files).
3. For `PROJECT` or `TASK`, call `finalizeAttachmentUpload(uploadId)`. Select `id filename mimeType kind byteSize createdAt targetType targetId reference`. Concurrent retries return the same attachment while the upload record exists. For an atomic task batch use `attachUploadedImages(taskId, uploadIds)`, which takes every accepted type despite its name.
4. For `TASK_COMMENT`, `PROJECT_COMMENT` or `DECISION_COMMENT`, pass `uploadIds` with the matching parent in `addComment`. For `DECISION_ANSWER`, the current decider supplies them to `answerDecision` with `ifUpdatedAt` set to the decision’s `updatedAt` from before the upload. If the decision changed, read it again and reconfirm the answer. These submissions and task batches take up to 5 images and 3 other files, distinct IDs, 30 MiB in all, checked from the sizes given at prepare before any bytes are read. Failed transactions leave the uploads available until expiry. Retry an unchanged task batch or comment with the same IDs after a lost response. A committed retry returns the original result while the tickets exist. After expiry check the parent before removing and reselecting files.

Each upload is checked again by content when it is claimed (finalized or submitted): bytes that don't match the type its name gave it are refused, as in the public API.

`Comment.attachments`, `Decision.attachments` and `DecisionAnswer.attachments` list every file on a message, with its `kind`. Their `images` fields list only the images, for desktop apps that predate other files and show each one as an image.

`Project.attachments` lists metadata, `kind` and stable authenticated references, and `projectAttachment(id)` one file's. Link an image from a project description using Markdown; the description opens only images, and a link to any other file downloads it. Use `projectAttachmentContent(id)` for content up to 5 MiB (`text` and `untrustedNotice` for a text file, `untrustedNotice` for a PDF) or `attachmentDownloadUrl(id)` for an original. A signed download grants its holder access for ten minutes and rechecks the issuing user's workspace access on each GET. Members can call `deleteAttachment(id)` for project and task files. Comment and answer history stays immutable.

### Deployment and cleanup

Apply the Prisma migration with `bunx prisma migrate deploy` from backend, regenerate clients and roll out the server and clients together. This removes the old GraphQL Base64 upload mutation and image inputs. Existing objects, IDs and authenticated GETs remain valid. The public multipart intake still needs its 52 MiB request limit.

Set `PUBLIC_URL` to the externally reachable API origin and configure `JWT_SECRET`. Local development uses `ATTACHMENT_STORAGE_DIR=./.attachments` and defaults to localhost on PORT (4000). Production uses a private Tigris bucket with BUCKET_NAME, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and optionally AWS_REGION. Grant the backend read, write and delete access to pending/ and attachments/. Keep pending/ private. Set a one-day expiration rule on pending/ as a fallback for late PUTs. Never expire attachments/ this way.

Signed upload links point to the API. Set optional `ATTACHMENT_LINK_ORIGIN` to change the origin of signed upload and download links issued by hosted MCP. If unset, hosted MCP also uses the usual API origin. GraphQL callers, saved attachment references and OAuth continue to use `PUBLIC_URL`. The API handles browser CORS preflights and stages the bytes in storage. The proxy must forward Content-Length and accept PUT bodies up to 10 MiB. After deploying this change, leave the bucket's existing CORS rule in place until any outstanding direct upload links expire (ten minutes). The bucket needs no CORS rule for new links.

Redact query strings in proxy and storage access logs. Treat all signed URLs as secrets.

Finalization verifies workspace, user, parent, size, type and signature, then writes a snapshot under a fresh private key. Tigris can accept an oversized staging object, but Orca checks response headers before buffering and refuses finalization. The five-minute sweep removes staging objects and tickets one hour after expiry and unclaimed copies after one hour. Database triggers enqueue deleted files, including cascades, for the same sweep. Archiving retains the parent and its history.

## Task attachments

A task can have attachments of any [accepted type](#attachment-types), such as screenshots and the app's log from a bug report. The task page shows up to five image thumbnails. Additional images, including images in comments and decision answers, appear as buttons with filenames and sizes. Opening a button downloads the original and closing the viewer releases it. Every file that isn't an image (text, Markdown, CSV, JSON or PDF) is listed by name and size with a Download button, apart from the images, on tasks, projects, comments and answers alike, and its content is never shown. The desktop app saves the file through a save dialog; the web app downloads it.

- **Download:** `GET /attachments/:id` with a session JWT returns the file to members of the attachment's workspace (for a task's, members who can see the task). Anyone else gets 404, the same as for a missing attachment. API keys and OAuth tokens are refused. A signed URL from `attachmentDownloadUrl(id)` or MCP's `get_attachment_download_url` downloads any attachment with the same headers, and without the untrusted notice. Images are served inline with their exact type. A text file is served as its type with `; charset=utf-8` (`text/plain`, `text/markdown`, `text/csv`, `application/json`), a PDF as `application/pdf`, and any other stored type as `application/octet-stream`, each with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox`, so a browser saves it rather than showing it, and couldn't run script from it if it were opened. Every response has `X-Content-Type-Options: nosniff`.
- **GraphQL:** `Task.attachments` lists them, each with `kind` (`IMAGE`, `TEXT`, `PDF`, or `FILE` for a type Orca doesn't take), and `taskAttachment(id)` fetches one. `taskAttachmentContent(id)` returns one file up to 5 MiB: its bytes base64-encoded in `contentBase64` for every kind, for a text file its content in `text`, and for every file that isn't an image a notice in `untrustedNotice`. `contentBase64` is filled for text too, so desktop apps that predate text attachments keep working. It is a top-level query, so one request reads at most one file.
- **MCP:** `get_task` lists a task's attachments, and `get_task_attachment` returns an image as an image. It returns a text file as text, one page at a time, after a notice that the text is untrusted input: by default the last 40,000 bytes, where a log's newest lines are, or up to 80,000 bytes from `offset`. The notice says which bytes it returned and the `offset` to ask for next. A PDF comes back as an embedded file (a `resource` block with its bytes in `blob`) after the same notice. Files over 5 MiB are refused with a pointer to `get_attachment_download_url`. `get_project_attachment` does the same for a project's files.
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
