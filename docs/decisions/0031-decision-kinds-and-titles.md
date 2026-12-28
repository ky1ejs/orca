# 0031: Decisions have kinds and short titles

- **Date:** 2026-12-28
- **Status:** accepted

## Context

Decision records need to be scannable and distinguish what kind of response they need. A question alone does not tell a reader whether to choose, approve a step, do something, or check a result.

## Decision

Decisions may carry an optional title of up to 80 characters and an optional kind. The kinds follow the agent-loop decision model:

- **CHOOSE:** pick one of the options the goal leaves open.
- **APPROVE:** say yes or no to a step the loop may not take alone.
- **DO:** take an action the loop cannot or must not take.
- **CHECK:** verify something only the decider can verify.

When the title is absent, show the question. An absent kind behaves as CHOOSE. Existing records remain unset; adding the fields does not infer a kind from their question or options.

## Reason

The explicit kind makes lists filterable while keeping existing records intact. Falling back to the question preserves a useful display title without a backfill.

## Would reopen it

Evidence that the four kinds do not cover the decisions Orca needs, or that an absent kind should have different semantics.
