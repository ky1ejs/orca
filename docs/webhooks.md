# Webhooks

A webhook tells an agent, or any service, when something changes in an Orca workspace, so it doesn't have to poll. Orca sends an HTTPS POST to the webhook's URL for each event it subscribes to.

A receiver needs a public https address. An agent or script without one can poll the [change feed](changes.md) instead, which records the same events with the same data.

## Registering a webhook

Any workspace member can register one, over the remote MCP server or GraphQL. A webhook belongs to the member who made it and only reports on the workspace it was made in.

- **MCP:** `create_webhook` with `workspaceId`, `url` and `events`. `list_webhooks`, `get_webhook`, `update_webhook`, `rotate_webhook_secret`, `ping_webhook` and `delete_webhook` manage it (see [docs/mcp.md](mcp.md)).
- **GraphQL:** `createWebhook(input: { workspaceId, url, events, description })`, selecting `signingSecret`. The other operations are `webhooks`, `webhook`, `updateWebhook`, `rotateWebhookSecret`, `pingWebhook` and `deleteWebhook`.

The URL must use https and a public host name or address. Orca refuses `localhost`, single-label names, names under `.local`, `.internal`, `.flycast`, `.arpa`, `.test`, `.invalid` and `.example`, and private, loopback, link-local and other reserved addresses. It checks again each time it connects, so a name that later resolves to a private address gets no request. A workspace can have 25 webhooks.

Only its creator can change a webhook or read its secret. A workspace owner can see and delete any of the workspace's webhooks. A webhook whose creator leaves the workspace gets no more events.

When the webhook is created, and when its URL changes, Orca sends it a `webhook.ping`.

## Events

| Event                | GraphQL / MCP name   | Sent when                                                                                      |
| -------------------- | -------------------- | ---------------------------------------------------------------------------------------------- |
| `task.changed`       | `TASK_CHANGED`       | A task is created, changed or archived, gets a comment, a link, a sub-task or a pull request   |
| `task.deleted`       | `TASK_DELETED`       | A task is deleted for good (the public API's purge)                                            |
| `project.changed`    | `PROJECT_CHANGED`    | A project is created, changed or archived, or gets a comment                                   |
| `initiative.changed` | `INITIATIVE_CHANGED` | An initiative is created, changed or archived                                                  |
| `decision.changed`   | `DECISION_CHANGED`   | A decision is filed, changed, answered, acknowledged, cancelled or reopened, or gets a comment |
| `comment.added`      | `COMMENT_ADDED`      | A comment is added to a task, project or decision                                              |
| `webhook.ping`       | (always sent)        | The webhook is created, its URL changes, or someone pings it                                   |

Orca sends one request per event. A change that touches two tasks, such as a link between them, sends a `task.changed` for each.

## Requests

```http
POST /your/path HTTP/1.1
content-type: application/json
user-agent: Orca-Webhooks/1
webhook-id: cmj4...
webhook-timestamp: 1765706400
webhook-signature: v1,K5o...=

{"type":"task.changed","timestamp":"2026-12-14T10:00:00.000Z","data":{...}}
```

The body holds the event's `type`, when it was queued, and `data`. Data holds ids and state, never titles, descriptions, answers or comment bodies: fetch those with `get_task`, `get_decision` or `list_comments`, which check your access as usual.

- **Task:** `id`, `displayId`, `workspaceId`, `projectId`, `parentId`, `status`, `priority`, `assigneeId`, `isExternal`, `archivedAt`, `updatedAt`. `task.deleted` has `id` and `workspaceId` only.
- **Project:** `id`, `workspaceId`, `initiativeId`, `completedAt` (when it was marked done, else null), `archivedAt`, `updatedAt`.
- **Initiative:** `id`, `workspaceId`, `archivedAt`, `updatedAt`.
- **Decision:** `id`, `displayId`, `workspaceId`, `status`, `deciderId`, `createdById`, `askerType`, `chosenOption`, `answeredAt`, `acknowledgedAt`, `updatedAt`, `blockedTasks` (each with `id` and `displayId`), `blockedProjects` (each with `id`).
- **Comment:** `id`, `workspaceId`, `taskId`, `projectId`, `decisionId` (one of the three is set), `authorId`, `authorLabel`, `createdAt`.
- **Ping:** `webhookId`, `workspaceId`.

## Verifying a request

Requests are signed to the [Standard Webhooks](https://www.standardwebhooks.com) spec, so its libraries verify them with the webhook's `signingSecret` (`whsec_...`):

```ts
import { Webhook } from "standardwebhooks";

const payload = new Webhook(secret).verify(rawBody, headers);
```

To check by hand: base64-decode the secret after `whsec_`, compute the HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>` with those bytes, base64-encode it and compare it, in constant time, with each space-separated `v1,<signature>` entry in `webhook-signature`. Reject a request whose timestamp is more than 5 minutes from now.

After `rotateWebhookSecret` the header carries two signatures for 24 hours, one with the new secret and one with the old, so a receiver can switch secrets without missing a request.

## Delivery

- Answer with a 2xx status within 10 seconds. Do slow work after answering. Orca reads only the status, and doesn't follow redirects.
- A failed request is tried again after about 10 seconds, 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours and 6 hours, then given up. A retry has the same `webhook-id`, so use it to drop a request you've already handled.
- Orca disables a webhook when the receiver answers `410 Gone`, or when it gives up on a delivery (after all its retries) 3 days or more after it first gave up on one, with nothing succeeding in between. `failingSince` shows when it first gave up. `updateWebhook` with `enabled: true` (or `update_webhook`) turns it back on. Requests queued while it was disabled aren't sent.
- Each event is queued in the same database write as the change that causes it, so a restart or deploy can't lose one.
- Requests can arrive out of order. Compare `updatedAt`, or fetch the item, rather than trusting arrival order.
- `get_webhook` (or `Webhook.deliveries`) shows the last week of requests, each with its attempts, last status and error.

Webhooks are on when the server has `WEBHOOK_SIGNING_KEY` set. Without it, `createWebhook` returns the error code `WEBHOOKS_UNAVAILABLE`.
