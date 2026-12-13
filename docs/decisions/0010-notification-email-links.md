# 0010: Notification emails link each decision and task to its page in the web app

- **Date:** 2026-12-13
- **Status:** accepted
- **Supersedes:** [0009](0009-notification-emails.md)

## Context

0009 sent plain-text emails with one link to the web app's home, because the web app had no addresses for a decision or task. It said an email that needs to link to one would reopen it. The web app now has those addresses (`toPath` and `fromPath` in `web/src/renderer/navigation/routes.ts`), and the first real email left its reader to find the decision themselves.

## Decision

Everything in 0009 stands, with one change: under each decision and task, the email gives a link to its page in the web app, built from the origin of `ORCA_APP_URL`, the workspace slug and the display ID, such as `ORCA_APP_URL/orca/decisions/ORCA-D3`. With no `ORCA_APP_URL`, or one that isn't http(s), the email has no links. The email stays plain text.

## Reason

A link straight to the decision lets the person answer it in one tap from any device. The web app opens any address (Cloudflare serves it for every path) and keeps the address through sign-in, so the link works for someone signed out. Building the link from the same path shape the router reads, with a web test on those shapes, keeps the two from drifting apart.

## Would reopen it

Push notifications in the desktop app or on a phone, emails that need more than plain text, a change to the web app's addresses, or a second email provider.
