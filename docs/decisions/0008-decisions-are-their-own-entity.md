# 0008: Decisions are their own entity, answered only by their decider

- **Date:** 2026-12-12
- **Status:** accepted; its answer-in-words-alone clause and reopening clearing the answer are superseded by 0018

## Context

Agents working on a goal often need a person to choose something before they can go on. They filed each such question as an ordinary task assigned to that person, so questions mixed with work in task lists, nothing recorded who asked or what was recommended, and there was no single place to see every question waiting on someone.

## Decision

A `Decision` is its own model, numbered per workspace (`ORCA-D3`). It records the question, who asked it (a person, an agent or a bot, with a name for the last two), the options in order with an optional recommendation and its reason, the one member who decides, the tasks that wait on it, and the answer: a chosen option, words, or both. It is OPEN, ANSWERED or CANCELLED. Only the decider's account can answer. Any member can change, cancel or reopen it, but only the member who filed it or its decider can hand it to another decider; reopening keeps the old answer in its activity. `myDecisions` lists what waits on you across every workspace. The web app shows and answers decisions but has no form to file one: agents and people file them through the MCP tools and the API.

## Reason

A question is not work: it has one person who can settle it, a set of options and an outcome that other work waits on. Keeping it apart lets an agent stop on it, lets the person find everything waiting on them in one list, and keeps the record of what was chosen and why. Limiting the answer to the decider keeps the choice with the person the question was put to. An agent that signs in as the decider can still answer, so agents that run on a person's own token should not file questions to that person and answer them.

## Would reopen it

Decisions that more than one person must agree on, or a need to file decisions from the app often enough to justify a form.
