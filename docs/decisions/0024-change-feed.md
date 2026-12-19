# 0024: A change feed read from a cursor, numbered per workspace by a locked head row

- **Date:** 2026-12-19
- **Status:** accepted

## Context

[0022](0022-outgoing-webhooks.md) let agents register webhooks, but a webhook needs a public https receiver, which an agent on a laptop or in a sandbox doesn't have. Without one, an agent that waits on a decision or a task re-reads it with `get_task` or `list_decisions`, and every reply stays in its context. Kyle prefers polling from a script, "as long as the agent makes some script do it like it does with gh": the script waits, costing no tokens, and the agent reads only what it prints. That needs one cheap request that answers "anything new?" for everything the script watches, and never misses a change between two requests.

## Decision

- **A per-workspace feed of events, read after a cursor.** `Query.changes(workspaceId, after, events, taskIds, projectIds, decisionIds, first)` and the `list_changes` MCP tool return the matching events after the cursor, oldest first, a new cursor, `hasMore` and `missedEvents`. Called without `after`, it returns the current cursor and no events. Any member of the workspace can read it, with the same access as the webhooks and MCP tools it mirrors.
- **The events and filters are the webhooks'.** Each event is a `WebhookEventType` with the same thin `data` a webhook gets (ids and state, never titles or bodies), so there is one event language for both. Besides the event type, the feed filters on what an event is about: tasks, projects and decisions, by id or display ID. A webhook can't, because its filters are set once at registration; a poller states what it is waiting for on each call.
- **Events are recorded in the change's transaction, by `writeChanges`.** They are rows of their own (`ChangeEvent`), one per change, not read from the webhook deliveries: those exist only for a webhook that subscribes, and only while webhooks are on.
- **Each workspace numbers its events through one locked row.** As the last step of the transaction, `recordChanges` increments `ChangeFeedHead.seq` and inserts the events with the numbers it took. The head row stays locked until the transaction commits, so a second writer in the same workspace waits there and takes its numbers only after the first has committed or rolled back. Events therefore become visible in number order, with no gaps. A reader reads the head first, then the events up to it, and every one of those has committed. The cursor is the last event's number as a decimal string.
- **The head is the last lock a write takes.** Taking it at the end of the transaction means a transaction holding it waits on nothing else, so it can't be part of a deadlock, and two writers in a workspace wait on each other only between their last statement and their commit. Bumping an existing head checks no foreign key. Creating one does, and that check needs a key share on the `Workspace` row, which a write that locks the workspace (moving a task under a parent) may hold while it waits for the new head: a deadlock. So every workspace gets a head at 0 when it is created (the migration made one for each that existed), and a write that still finds none takes the key share first, before it holds anything on the head.
- **Kept a week, pruned from the oldest.** An hourly job deletes, per workspace, every event up to the newest one older than a week. What is kept always runs without a gap up to the head, so a cursor that fell behind it is detected and reported as `missedEvents`, with the events that remain.
- **Pages of 50 by default, up to 200.** Without `hasMore`, the returned cursor is the head, not the last matching event, so the next call doesn't scan the events the filters skipped.
- **Scripts use a session token.** `/graphql` takes a session token from `login` (30 days); the `/mcp` OAuth tokens are bound to `/mcp`. API keys don't reach `/graphql` and aren't given a read scope here: they belong to services, and the readers this is for are agents acting as a member.

## Reason

- A cursor that marks a place in a gapless, ordered sequence is what makes polling safe: nothing between two calls is missed, however long the gap, until it is older than a week. Timestamps can't do that, since a transaction that started earlier can commit later, and Postgres sequences hand out numbers in the order transactions ask, not the order they commit.
- Serialising each workspace's writers for the moment between their last statement and their commit is cheap at Orca's scale. The alternatives were reading only transactions older than the oldest running one (`pg_current_snapshot()`), which any long transaction anywhere in the database holds back, and a single global sequence with a lag, which can still skip a slow transaction.
- Stripe's `/events` and GitHub's events API work the same way: thin events, a cursor, and fetching the details with the caller's own access.

## Would reopen it

Write volume in one workspace high enough that waiting on the head shows in write latency, agents needing longer retention or events older than a week, or services that should read the feed with an API key rather than as a member.
