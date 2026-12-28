# Change feed

The change feed lists what changed in a workspace after a cursor, oldest first. A script that waits for a change asks it "anything new since my cursor?" in one request, however many tasks or decisions it watches, and gets the new events and a new cursor back. Nothing that happens between two calls is skipped. It is for agents and scripts that can't receive [webhooks](webhooks.md), such as one running on a laptop: a script polls, and the agent reads only what the script prints when something matches, so waiting costs the agent no tokens.

## Reading it

- **GraphQL:** `changes(workspaceId, after, events, taskIds, projectIds, decisionIds, first)`, as a member of the workspace. A script sends it to `/graphql` with a session token from `login` (see Scripts, below).
- **MCP:** `list_changes`, with the same arguments (`limit` in place of `first`). It returns `data` as JSON rather than a string, and leaves out the ids an event doesn't have.

```graphql
query {
  changes(
    workspaceId: "ws1"
    after: "41"
    taskIds: ["cmj4task42"]
    decisionIds: ["cmj4decision3"]
  ) {
    events {
      cursor
      event
      occurredAt
      taskId
      projectId
      decisionId
      data
    }
    cursor
    hasMore
    missedEvents
  }
}
```

1. Call it once without `after`. You get no events and the current `cursor`.
2. Call it again with `after` set to the last `cursor` you got. You get the events after it that match, and a new `cursor`.
3. Keep the newest `cursor` and repeat. An answer with no events still returns a `cursor`: keep using the one you have or the new one, they mean the same.

A cursor is a decimal string, numbered per workspace. Treat it as opaque, and use it only with the workspace that gave it. A cursor beyond the workspace's newest event, or anything that isn't a cursor, gets `BAD_USER_INPUT`.

## Filters

The filters are the ones webhooks use, plus the items an event is about:

| Argument      | Matches                                                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events`      | These event types: `TASK_CHANGED`, `TASK_DELETED`, `PROJECT_CHANGED`, `INITIATIVE_CHANGED`, `DECISION_CHANGED`, `COMMENT_ADDED` (see [webhooks](webhooks.md#events))                                          |
| `taskIds`     | A task's own events and comments on it. IDs or display IDs such as `ORCA-42`                                                                                                                                  |
| `projectIds`  | A project's own events, its tasks' events (deletions included), and comments on the project. A task's event counts for the project it is in after the change, so a task moved out shows under its new project |
| `decisionIds` | A decision's own events and comments on it. IDs or display IDs such as `ORCA-D3`                                                                                                                              |

`events` narrows whatever the others match. `taskIds`, `projectIds` and `decisionIds` together match events about any of them. Each takes up to 100 ids. A display ID that names nothing in the workspace gets `BAD_USER_INPUT`; an id is used as given, so a deleted task's id still matches its `TASK_DELETED` event.

A script that keeps polling should watch tasks and decisions by ID, not display ID. A display ID can stop naming anything: once the public API's purge deletes a task, its display ID names nothing, so a poll that names it fails and the script never sees its `TASK_DELETED` event; and renaming the workspace's slug changes every task's and decision's display ID. Look the IDs up once with `get_task` and `get_decision` before the script starts.

## Answers

| Field          | Meaning                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `events`       | The matching events after your cursor, oldest first, at most `first` (default 50, up to 200)                                         |
| `cursor`       | Pass it as `after` next time. Without `hasMore` it is the workspace's newest event, so events your filters skipped aren't read again |
| `hasMore`      | More events matched than `first`. Call again with `cursor` straight away                                                             |
| `missedEvents` | Events after your cursor were deleted before you read them. Read the items you watch again rather than trusting the events alone     |

Each event has its own `cursor`, its `event` type, `occurredAt`, the `taskId`, `projectId` and `decisionId` it is about, and `data`: the same JSON a webhook's `data` holds ([webhooks](webhooks.md#requests)), ids and state only, never titles, descriptions, answers or comment bodies. Fetch those with `get_task`, `get_decision` or `list_comments`.

A project check or metadata edit produces a `PROJECT_CHANGED` event. Read the latest values with `get_project`.

A comment on a task gives two events, the task's `TASK_CHANGED` and the `COMMENT_ADDED`, as for webhooks.

## Keeping

Events are kept for a week, then deleted oldest first. A cursor older than that gets `missedEvents: true` and the events that are left. Events are recorded whether or not the server has webhooks turned on.

## Scripts

A script that waits for a change loops: call `changes` with its cursor, exit and print the events when any match, otherwise sleep and call again. Polling every 15 to 30 seconds costs Orca one small query each time. The `/mcp` endpoint's OAuth tokens don't work on `/graphql`, so the script signs in with a session token from `login`, which lasts 30 days ([mcp.md](mcp.md#static-bearer-token)):

```sh
curl -s "$ORCA_URL/graphql" \
  -H "Authorization: Bearer $ORCA_TOKEN" \
  -H 'Content-Type: application/json' \
  -d "$(jq -n --arg w "$WORKSPACE_ID" --arg after "$CURSOR" '{
    query: "query($w: ID!, $after: String) { changes(workspaceId: $w, after: $after, decisionIds: [\"cmj4decision3\"]) { events { cursor event data } cursor hasMore missedEvents } }",
    variables: { w: $w, after: $after }
  }')"
```

Keep the cursor in a file, so a restarted script carries on where it stopped.
