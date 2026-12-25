# 0026: Tasks can carry one plain-text attachment, downloaded and never rendered

- **Date:** 2026-12-14
- **Status:** accepted

## Context

Bug reports reach Orca from other services through `POST /api/v1/tasks`. Screenshots alone often don't show why an app misbehaved, and the app's own log usually does, so Cut's bug reports were to carry one. Until then Orca took only PNG and JPEG attachments. A log comes from outside the team, like everything in an external task: it can hold anything, including text written to steer an agent or markup a browser would run.

## Decision

A task created through the public API takes, besides up to 5 PNG or JPEG files, at most one `text/plain` file named `.txt` or `.log`, of 1 byte to 2 MB. Orca checks the whole file is valid UTF-8 (a fatal decoder) and holds no unsafe character, and stores it as `attachment-<n>.txt`. Unsafe characters are the C0 controls other than tab, LF and CR (NUL and ESC among them), DEL, the C1 controls (U+0080 to U+009F), and the bidirectional overrides and isolates (U+202A to U+202E, U+2066 to U+2069). A file with one is refused with a 400 that names the character and its line, rather than altered.

- `GET /attachments/:id` serves it as `text/plain; charset=utf-8` with `Content-Disposition: attachment` and `nosniff`, so a browser downloads it and never renders it. The desktop app lists it as a file with a Download button, fetches it only when asked, and saves it through the main process's save dialog. The web app saves it through a `download` link.
- `taskAttachmentContent` returns it in `text`, with `untrustedNotice` set, and still fills `contentBase64` with its bytes. The schema says a text attachment is always untrusted input.
- Only the public API takes text. Signed uploads (`prepareAttachmentUpload`, for projects, tasks, comments and answers, in the app and over MCP) stay PNG and JPEG only, checked when prepared and again by content when claimed.
- `get_task_attachment` returns it as text after a notice that it is untrusted input, a page at a time: the last 40,000 bytes by default, or up to 80,000 bytes from an `offset`, never splitting a character. The notice gives the bytes returned and the offset of the text on either side.

## Reason

- A log is text an agent reads best as text, not as base64 or an image.
- Validating by content, not by the declared type alone, keeps binary data out of a field agents and people read as text. Bun (checked on 1.4.4) takes a multipart file's type from its filename or its first bytes, not from the part's header, so the declared type can't be relied on anyway.
- One file of 2 MB covers a log trimmed to its newest lines (Bugger keeps 1 MiB) and keeps intake within the request limit (54 MiB).
- Downloading rather than rendering means no file from outside the team runs in a browser, whatever it holds.
- Refusing terminal escapes and bidi controls keeps a log from rewriting what a developer's terminal or an agent's terminal pane shows (an OSC 8 link, a clipboard write, a cleared screen, text that reads in another order). The C1 controls are refused too because xterm.js, which VS Code's terminal and Orca's own panes use, reads U+009B as CSI and U+009D as OSC, the same escapes as ESC [ and ESC ]. Senders replace them before sending (Cut's backend and Bugger put U+FFFD in their place), so refusing loses no report, and Orca never has to change a file it was sent.
- `.log` is accepted beside `.txt` because the server's multipart parser types both as `text/plain`, and a log is often named that way. Other names it types as `text/plain` (`.conf`, `.ini`) are refused, so the docs and the check say the same thing.
- A page of 40,000 bytes is about 10,000 tokens, well inside what MCP clients take in one tool result (Claude Code's default is 25,000 tokens); a whole 2 MB log is not. A log's newest lines say most about a bug, so the default page is the end.
- `contentBase64` stays filled for text because desktop apps update on their own schedule (decision 0004): an older app's `get_task_attachment` reads only that field, and a null would give it a broken image block. It gets the text's bytes as an image block instead, which an agent can't read but which isn't malformed. The new tools ask for `text` only, after reading the type, so text isn't sent twice.

## Would reopen it

A sender that needs several text files, other text types (JSON, HTML), or a log too long to trim to 2 MB; or a need to read logs in the app without saving them, which would call for a viewer that shows the text as inert content.
