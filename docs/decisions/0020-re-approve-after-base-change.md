# 0020: A pull request is approved again when its base changes

- **Date:** 2026-12-18
- **Status:** accepted

## Context

`auto-approve.yml` approves an admin's pull request when it is opened, reopened or pushed to. When a stacked pull request's lower branch merged, GitHub moved it onto `main` and dismissed its approval ("The base branch was changed"). Nothing approved it again, so it couldn't merge without an admin's bypass (#328 on 2026-12-18). Its checks carried over, as decision 0019 expects.

## Decision

`auto-approve.yml` also runs on the `edited` event, and its job runs only when the edit changed the base. The check on who opened the pull request is unchanged: only an admin's pull request is approved.

## Reason

- A base change is the only edit that dismisses an approval, so it is the only one that needs a new one. Title and body edits skip the job.
- It approves the same head commit it would approve on a push, for the same author, so it trusts no one new. Changing a pull request's base needs write access.
- The approval job isn't a required check, so a skipped run hides nothing, unlike the `status` job in decision 0019.

## Would reopen it

Moving to the engineering rules' review gate and approver app, which approve without GitHub Actions' own token and also cover who pushed, not only who opened the pull request.
