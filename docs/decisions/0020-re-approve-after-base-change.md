# 0020: A pull request is approved again when its base changes

- **Date:** 2026-12-18
- **Status:** accepted

## Context

`auto-approve.yml` approves an admin's pull request when it is opened, reopened or pushed to. When a stacked pull request's lower branch merged, GitHub moved it onto `main` and dismissed its approval ("The base branch was changed"). Nothing approved it again, so it couldn't merge without an admin's bypass (#328 on 2026-12-18). Its checks carried over, as decision 0019 expects.

## Decision

`auto-approve.yml` also runs on the `edited` event, and its job runs only when the edit changed the base. It approves again only when the old base, at the commit it pointed to when the base changed, is the head of a pull request that merged into the new base, which is the move GitHub makes by itself. The check on who opened the pull request is unchanged: only an admin's pull request is approved. Other edits run in a concurrency group of their own, so they can't cancel a push's approval that is still running.

## Reason

- A base change is the only edit that dismisses an approval, so it is the only one that needs a new one. Title and body edits skip the job.
- After the automatic move, the pull request brings onto `main` only its own commits, the same ones a push already approved for the same author, so it trusts no one new.
- Moved by hand before the pull request below merges, it would also bring that branch's unmerged commits, which could be an update the engineering rules hold for a person, such as a GitHub Actions bump. So that case isn't approved again and waits for a person.
- The approval job isn't a required check, so a skipped run hides nothing, unlike the `status` job in decision 0019.

## Would reopen it

Moving to the engineering rules' review gate and approver app, which approve without GitHub Actions' own token and also cover who pushed, not only who opened the pull request.
