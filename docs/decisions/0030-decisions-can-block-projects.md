# 0030: Decisions can block projects

- **Date:** 2026-12-27
- **Status:** accepted, extends [0008](0008-decisions-are-their-own-entity.md)

## Context

An answer can hold up an entire project. Linking the decision to a task that represents the project makes the dependency harder to find and requires a task solely to hold the link.

## Decision

A decision can link to projects in its workspace as well as individual tasks. A project lists its linked decisions with open ones first. The decision page links back to each waiting project. Individual tasks keep their own blocking status, even when their project waits on a decision.

Home and the project and task decision bands measure impact by counting each
active task once across direct links and non-archived project links. Finished,
cancelled and archived tasks do not count. The bands use the GraphQL
`activeBlockedTaskCount` field and open the decision first when the count
reaches five or is unavailable. Quick answers also check the current count
in the answer transaction, so a recently reopened task can require review
even before the band refreshes. During a backend rollout, the web app retries
task and goal reads that reject the impact field and treats the count as
unavailable.

## Reason

The decision belongs on the project when the answer governs the project's outcome. Tasks within that project may still be ready to work on.

## Would reopen it

A need to suspend all work in a project that is waiting on an answer.
