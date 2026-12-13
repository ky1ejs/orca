# 0009: Orca emails a person when a decision or task waits on them

- **Date:** 2026-12-12
- **Status:** accepted

## Context

Agents file decisions (0008) and assign tasks, and the person they wait on often isn't looking at the app. The bell shows workspace invitations only, and the desktop app has no push notifications. The agent loop's "notify the decider" step needs Orca itself to reach that person.

## Decision

The server emails a person when a decision is put to them (filed, handed to them or reopened) or a task is assigned to them. A person doing this to themselves in the app gets no email; an agent signed in as them through the remote MCP server (`viaAgent`) counts as someone else, because they didn't see it happen. A user's events are batched into one plain-text email that links each item to its page in the web app (added 2026-12-13, once the web app had addresses for them), and each item is checked again at send time so nothing that no longer waits on them is sent. Emails go through Resend's HTTP API, with a key that can only send, from a domain verified in Resend. Delivery is at most once: rows are marked taken before the send, so a crash loses an email rather than sending it twice, and a retried send carries an idempotency key so Resend drops a copy of one it had already accepted. Each person can turn the emails off. With no Resend key set, the server sends nothing and behaves as before.

## Reason

Email reaches the person on any device without building push for the desktop app. One email per burst keeps an agent filing several decisions from flooding an inbox. A missed email costs less than a duplicate, because the work still shows in the app. Resend needs only an API key and DNS records, and a send-only key limits what a leaked key can do.

## Would reopen it

Push notifications in the desktop app or on a phone, emails that need more than plain text, or a second email provider.
