# 0016: Tasks can carry one plain-text attachment, downloaded and never rendered

- **Date:** 2026-12-14
- **Status:** accepted

## Context

Bug reports reach Orca from other services through `POST /api/v1/tasks`. Screenshots alone often don't show why an app misbehaved, and the app's own log usually does, so Cut's bug reports were to carry one. Until then Orca took only PNG and JPEG attachments. A log comes from outside the team, like everything in an external task: it can hold anything, including text written to steer an agent or markup a browser would run.

## Decision

A task created through the public API takes, besides up to 5 PNG or JPEG files, at most one `text/plain` file of 1 byte to 2 MB. Orca checks the whole file is valid UTF-8 (a fatal decoder) with no NUL byte, and stores it as `attachment-<n>.txt`.

- `GET /attachments/:id` serves it as `text/plain; charset=utf-8` with `Content-Disposition: attachment` and `nosniff`, so a browser downloads it and never renders it. The desktop app lists it as a file with a Download button and fetches it only when asked.
- `taskAttachmentContent` returns it in `text` (and `contentBase64` is null), and `get_task_attachment` returns it as a text block after a notice that it is untrusted input.

## Reason

- A log is text an agent reads best as text, not as base64 or an image.
- Validating by content, not by the declared type alone, keeps binary data out of a field agents and people read as text. Bun (checked on 1.4.4) takes a multipart file's type from its filename or its first bytes, not from the part's header, so the declared type can't be relied on anyway.
- One file of 2 MB covers a log trimmed to its newest lines (Bugger keeps 1 MiB) and keeps intake within the request limit (54 MiB).
- Downloading rather than rendering means no file from outside the team runs in a browser, whatever it holds.

## Would reopen it

A sender that needs several text files, other text types (JSON, HTML), or a log too long to trim to 2 MB; or a need to read logs in the app without saving them, which would call for a viewer that shows the text as inert content.
