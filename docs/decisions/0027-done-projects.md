# 0027: A done project keeps its date and folds out of the sidebar

- **Date:** 2026-12-25
- **Status:** accepted
- **Updated by:** [0029](0029-project-goals.md)


ORCA-244 removes the sidebar project tree. Project lists still group completed projects, and the active terminal switcher still includes sessions on completed projects.

## Context

Every project showed in the sidebar for good. The only way to get a finished one out was to delete it (`archivedAt`), which hides it everywhere and can't be undone through the API, so finished projects crowded out the ones in play.

## Decision

A project has `completedAt`, null while it's active. `updateProject(input: { done: true })` sets it and `done: false` clears it; the server picks the time, and marking a done project done again keeps its date. People use Mark done and Reopen on the project's page, agents `update_project` with `done`. Any member can do either. Its tasks don't change, and open ones don't stop it: the page says how many are still open.

The sidebar lists only active projects. Under them, in each initiative and in the standalone list, a row such as "2 done" opens the done ones in place, latest first. It starts closed. The project lists on the home, Projects and initiative pages fold done projects the same way. Nothing else hides them: search, addresses, My Tasks, task pages, the project pickers, active terminals and the API's lists all still include them, with `completedAt` for a client that wants to filter.

Orca never marks a project done or reopens one by itself.

## Reason

- "Done" and "deleted" are different answers to where a project went, so done doesn't reuse `archivedAt`.
- One nullable date is the whole state, as `archivedAt` already is, and it orders the done list. A status enum would add a second fact to keep in step for no state anyone has asked for.
- The count keeps finished work one click away and explains why the list is short. A setting for which projects show would be one more thing to keep per person, and would say less than the project's own state does.
- A project with every task done isn't always finished, since more tasks may come, and a finished one can have leftovers. Only a person or an agent knows.
- The field is additive, so an older desktop app (decision 0004) keeps showing every project.

## Would reopen it

A need for more states (planned, paused), for hiding an active project from one person's sidebar only, or for initiatives to be done too: today an initiative stays in the sidebar when all its projects are done.
