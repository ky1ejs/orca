# 0029: A project's Done when checks describe its outcome

- **Date:** 2026-12-27
- **Status:** accepted
- **Updates:** [0027](0027-done-projects.md)

## Context

A project used as a goal needs to record the outcome its tasks are working towards and the state of the agent run.

## Decision

A workspace member can replace a project's ordered `doneWhen` checks. Each check has `text` and `met`. A project with at least one check is working towards an outcome. An empty list means it is a list of tasks. The existing `done` action still controls `completedAt`, including when every check is met.

Project metadata uses the task rules for key-by-key updates, removals and limits. Both fields can be set on create and read back with the project. Clients can pass `ifUpdatedAt` when editing the checks or metadata. Check edits are recorded in project activity and reported as `PROJECT_CHANGED` events.

Both fields are additive. Existing projects begin with an empty list and empty metadata, and older clients can continue using the existing project fields and mutations.

The Projects page reads the workspaces the viewer belongs to and can filter to one. Outcomes with at least one in-progress, in-review or done task show progress. Other outcomes are not started. Lists show their open tasks, and cancelled tasks are excluded from both counts. Done projects fold away based on their completion date.

The working group puts outcomes waiting on the viewer first. Its count is the number of distinct open decisions blocking the project or one of its open tasks. Other outcomes show Moving until 48 hours have passed since the latest project edit, task edit or pull request link change. Initiatives have their own section. The overview refreshes on a filter change, on window focus and every 30 seconds while visible, including for workspaces other than the active one.

## Project page

Projects with checks show a task progress bar, the open decisions the signed-in person can answer, the checks, then work in flight, upcoming work and recent finishes. Direct task decisions set the task's waiting state, and decisions linked to the project are also shown. A decision that holds up five or more active tasks opens for review before an answer can be submitted. Both direct links and active tasks in blocked projects count toward that threshold, with duplicates counted once.

The Done list shows five tasks at a time, ordered by `Task.finishedAt`. The database sets that value when a task enters Done or Cancelled and clears it on reopen. The migration backfills from status audit events where available and uses the task's last edit date when there is no matching event. An empty checklist keeps the status-grouped task list and offers to add checks.

## Rollout

Deploy the backend with migration `20261227000000_project_done_when_and_metadata` and the GraphQL schema that adds `doneWhen` and `metadata` to `Project`, `CreateProjectInput` and `UpdateProjectInput` before releasing a desktop build with these MCP changes. The new desktop MCP client selects both fields for `create_project`, `get_project` and `update_project(full: true)`, including calls using only existing arguments. Those calls receive GraphQL validation errors against an older backend.

Deploy the migration that adds `Task.finishedAt` before serving the goal page. Older clients can continue querying the existing task fields.
