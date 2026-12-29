# 0033: Decision queue sorting, context and reading

- **Date:** 2026-12-29
- **Status:** accepted

## Context

The morning-use check (ORCA-D21) confirmed the Home queue worked and identified four changes in ORCA-269. The decider wanted to find recently raised work, scroll the desktop list and decision independently, see more context in each row, and read the details without expanding a disclosure.

## Decision

Home ranks by unfinished tasks held up, then oldest first. The decision queue starts in that order and offers Newest first by when a decision was raised. Sorting applies across workspaces and keeps the selected decision and its answer draft. Answering advances in the chosen order. Undo reopens the specific answer and selects it.

Queue rows show the workspace, asker, when the decision was raised, and the number of tasks held up. On wide screens the queue and selected decision scroll independently. Changing the selection returns the reading pane to the top. On phones the document scrolls and the answer action stays above the bottom tabs. This adds an exception to [0011](0011-the-page-scrolls.md) for the wide decision view.

The decision page shows the background or steps before the answer options. The answer shortcut moves to the controls, and linked tasks and comments are visible below them.

## Reason

The default order surfaces decisions that hold work up. Newest first supports reviewing what arrived recently. Independent panes let a decider browse a long queue without losing their place in a long decision, while inline background gives them the context to answer.

## Would reopen it

Evidence that the layout hides the queue or the answer action on commonly used screens.
