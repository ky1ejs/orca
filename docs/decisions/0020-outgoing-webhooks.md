# 0020: Outgoing webhooks are signed to Standard Webhooks and sent from a Postgres queue

- **Date:** 2026-12-14
- **Status:** accepted

## Context

Agents working through Orca poll to learn what changed: `list_tasks` with `updatedSince`, `list_decisions` with `answeredSince`. A loop that waits on a decision reads the workspace again and again. Kyle asked for agents to register webhooks so Orca tells them instead.

## Decision

- **A webhook belongs to a member and a workspace.** Members register them over GraphQL and the remote MCP server, which act as a person. Only the creator changes one or reads its secret; a workspace owner can also see and delete it. Events are queued only while the creator is a member, so a webhook never reports on a workspace its owner can no longer see. API keys can't register webhooks, since they never act as a person.
- **Events are the existing pubsub topics**, plus a new `commentAdded`. Every write that live subscriptions already hear about reaches webhooks too, and a new topic is the one place to add a new event.
- **The delivery rows are an outbox, written in the change's own transaction.** Every write that emits an event goes through `writeChanges` (`backend/src/changes.ts`), which runs it in a transaction and, before that commits, inserts a delivery row for each subscribed webhook. A change that commits always has its deliveries, even if the machine dies straight after, and a change that rolls back has none. Only after the commit does it publish to pubsub for live subscriptions and wake the sender, which also finds the rows on its 5-second poll if the wake is lost. The cost is that a failure to queue now fails the write, where a listener on pubsub would have logged it and lost the event, and that every write that emits now runs in a transaction, inside Prisma's 5-second limit, so a write that announces many changes at once (the public API's purge) works in chunks. Nothing is queued while webhooks are off. Payloads are thin: ids and state, never titles, descriptions, answers or comment bodies. The receiver fetches what it needs with its own access, and nothing sensitive is copied into the delivery table or sent to a URL that may belong to another service.
- **Signatures follow the Standard Webhooks spec** (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256>`), so receivers use its libraries rather than code written for Orca.
- **Secrets are derived, not stored.** Each webhook's secret is the HMAC-SHA256 of the server's `WEBHOOK_SIGNING_KEY` over its id and a version. A database leak exposes no secret, the creator can read the secret again, and rotation bumps the version and signs with both versions for 24 hours. Changing the server key changes every secret.
- **Deliveries are rows in Postgres.** Each event writes one row per subscribed webhook, holding the exact body. A sender on every machine claims due rows by moving their next attempt past a two-minute lease in one conditional update, so two machines never send the same attempt and a crash only delays one. Each round takes up to 4 due rows from each of the 25 webhooks with the oldest due rows and sends them all at once. A machine sends to up to 100 webhooks at once: a new round can start while earlier rounds' sends run, it skips webhooks still being sent to, and each webhook is freed as soon as its own sends finish. So slow or dead receivers hold up only their own deliveries until more than 100 are slow at once. Retries back off over about 9 hours (8 attempts). A webhook is disabled after a `410`, or when Orca gives up on a delivery three days after it first gave up on one with nothing succeeding since. Every delivery gets all its retries first, so a quiet spell after an outage can't disable a webhook on one failed request. Rows are kept a week, which also serves as each webhook's delivery log.
- **Outbound requests can't reach private networks.** Only https to a public host. Registration refuses private and reserved address literals and internal names, and the transport resolves every address of the host at connect time and refuses if any is private, which also stops DNS rebinding. No redirects, a 10 second limit, and the body is never read. `WEBHOOK_ALLOW_PRIVATE_URLS` relaxes this outside production only, for tests and local development.

## Reason

- Fly runs Orca on a private network with other apps and an internal DNS (`.internal`, `.flycast`, `fdaa::/16`); a server that calls URLs its users choose is a classic way into that network.
- A queue in the database Orca already runs needs no new service, survives restarts and deploys, and works with two machines. Notification emails already use the same pattern.
- Queueing from a pubsub listener after the commit would lose every event whose machine died, or was replaced in a deploy, between the commit and the insert, and an agent waiting on a webhook would wait forever. Writing the rows in the same transaction closes that gap without a separate outbox table and relay: the delivery table already is a durable queue that the sender polls. SQS, Redis or a broker would add a service and still need an outbox to be written with the change.
- Thin payloads and fetching with the agent's own access keep one access model: a webhook can't show more than the MCP tools would.

## Would reopen it

Receivers that need ordered delivery, so many webhooks that one row per event per webhook strains Postgres or slows the writes that queue them, or webhooks that should act as a workspace (an integration) rather than a member, which would need their own permission model.
