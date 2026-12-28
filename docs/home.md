# Home GraphQL API

The authenticated `home(workspaceId: ID, limit: Int = 5)` query reads one snapshot across the caller’s memberships. Pass a workspace ID to filter every section. Unknown workspaces, deleted workspaces, and workspaces without a membership all return `NOT_FOUND`. The limit applies independently to each list and accepts values from 1 through 100. Every list returns `items` and the full `totalCount` before that limit.

- `needsYou` ranks open decisions assigned to the caller by active blocked task count, then oldest decision first. `decisions` and `actions` provide the same ranking for the two Home panels. Actions are decisions of kind `DO` or `CHECK`. A direct link and a project link to the same task count once per decision. The same task can count for several decisions. `waitingTotal` counts unique tasks across all matching decisions, including decisions beyond the list limit. Active tasks have status `TODO`, `IN_PROGRESS`, or `IN_REVIEW` and are unarchived.
- `moving` lists unarchived, unfinished projects with an in-progress or in-review task that changed less than 48 hours ago. It shows the latest qualifying task first and counts all the project's unarchived, noncancelled tasks for progress.
- `goneQuiet` lists tasks in progress or review that last changed at least 48 hours ago, and unarchived, unfinished projects with work in progress or review whose project and noncancelled, unarchived tasks have all been quiet that long. An eligible project appears once and includes progress counts. Each row has `changedAt` and `quietForSeconds`. The oldest activity comes first. Task activity uses the later of the task update and its last pull-request link or unlink.
- `sinceLastVisit` lists pull request merges linked to unarchived tasks and unarchived projects currently marked done. It includes completions that became visible in the database after the last acknowledged snapshot, sorted by the actual merge or completion time, newest first. A delayed GitHub webhook appears once it commits, even when GitHub’s merge time predates the last visit. A first visit has a null timestamp and an empty list. Older pull requests without a recorded merge timestamp are omitted.

The sidebar uses `home(limit: 1) { needsYou { totalCount } }`. A direct selection
of this count uses a single aggregate over the same open decisions and current
workspace memberships as the overview. It skips ranking, activity reads, and
visit-token creation.

After showing the all-workspace snapshot with its complete list of new completions, call `recordHomeVisit(visitToken: String!)` with its `visitToken`. The token is bound to the signed-in person and expires after one day. A workspace-filtered response returns a null token, so viewing one workspace cannot acknowledge completions elsewhere. Acknowledgements advance completion visibility in database snapshot order. The displayed `lastVisitedAt` keeps the latest accepted `asOf`. Refreshing or filtering while reading Home does not require a new acknowledgement.

```graphql
query HomeOverview($workspaceId: ID) {
  home(workspaceId: $workspaceId) {
    asOf
    lastVisitedAt
    visitToken
    waitingTotal
    needsYou {
      totalCount
    }
    decisions {
      totalCount
      items {
        blockedTaskCount
        decision {
          id
          displayId
          title
          kind
          recommendedOption
        }
      }
    }
    actions {
      totalCount
      items {
        blockedTaskCount
        decision {
          id
          displayId
          title
          kind
        }
      }
    }
    moving {
      totalCount
      items {
        projectId
        name
        doneCount
        taskCount
        latestTask {
          displayId
          status
        }
      }
    }
    goneQuiet {
      totalCount
      items {
        id
        kind
        title
        changedAt
        quietForSeconds
      }
    }
    sinceLastVisit {
      totalCount
      items {
        id
        kind
        title
        completedAt
      }
    }
  }
}

mutation HomeVisited($visitToken: String!) {
  recordHomeVisit(visitToken: $visitToken)
}
```

## Home screen

Open Home from the navigation, at `/:workspace/home`, or at the workspace root
(`/:workspace`). Initiatives remain available at `/:workspace/initiatives`.
Home starts with Everywhere and its workspace selector scopes every section to
one workspace.

Home refetches after decision changes, every 15 seconds while visible, and when
the window comes back into focus. It acknowledges an all-workspace snapshot
after rendering all of its completions. Show more completions expands the view.
For backlogs above 100, `homeCompletionPage(workspaceId: ID, after: String)`
returns at most 100 completions and a cursor for the next page. The cursor is
bound to the person, workspace scope and fixed database visibility snapshot.
Only the final all-workspace page returns a visit proof. Completions that arrive
during paging stay eligible for the next visit, even if their completion
timestamp is older. On a backend without pagination, Home shows up to 100
completions and keeps the visit baseline. Filtered reads never acknowledge
completions.

Quick answers send the version shown on Home and use the guarded answer input.
A decision with five or more active blocked tasks opens in the decision detail
before it can be answered. The server evaluates the threshold again when the
answer is submitted. During backend rollout an unsupported quick answer opens
the decision without recording an answer. The receipt for each recorded answer
uses its exact answer timestamp for Undo and requires confirmation if the
asker has already acknowledged that answer.
