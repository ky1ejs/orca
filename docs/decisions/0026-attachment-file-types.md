# 0026: Attachments take a few file types everywhere; only images are rendered

- **Date:** 2026-12-14; widened 2026-12-25 from one plain-text file on tasks from the public API to the types below on every attachment.
- **Status:** accepted

## Context

Bug reports reach Orca from other services through `POST /api/v1/tasks`. Screenshots alone often don't show why an app misbehaved, and the app's own log usually does, so Cut's bug reports were to carry one. Until then Orca took only PNG and JPEG attachments. The first version of this record let only the public API add a single `text/plain` log to a task. The repository's owner asked for more: "That PR shouldn't just focus on tasks or just one non-image file, we should allow a few file types across all attachments". So the same few types now go on tasks, projects, comments and decision answers, through every way of attaching.

Any file can hold anything, whoever attached it: text written to steer an agent, markup a browser would run, or terminal escapes.

## Decision

`backend/src/attachments/attachment-types.json` is the one list. The public API, signed uploads (`prepareAttachmentUpload` for projects, tasks, comments and answers, in the app and over MCP) and the desktop app's pickers all go by it; the app keeps a copy that its tests compare with the list.

- **Images**, shown inline: PNG, JPEG, GIF and WebP, up to 10 MiB each.
- **Text**, downloaded and never rendered: plain text (`.txt`, `.log`), Markdown (`.md`), CSV (`.csv`) and JSON (`.json`), up to 2 MiB each.
- **PDF**, downloaded and never rendered, up to 10 MiB.
- One upload (a task from the public API, a comment, an answer or a task batch) takes up to 5 images and 3 other files. A signed upload's files (a comment, an answer, a task batch or a project's file, and so a selection in the desktop app's pickers) add up to at most 30 MiB, as before these types. A task from the public API takes 50 MiB in all, as before, within its body limit of that and 2 MiB for the JSON and framing: 52 MiB. The list names the two totals separately (`maxSignedUploadTotalBytes`, `maxPublicApiTotalBytes`).
- A file's type comes from its filename's extension, never from a declared type, and its bytes must match: images and PDFs by their first bytes, text by being valid UTF-8 (a fatal decoder) with no unsafe character. Unsafe characters are the C0 controls other than tab, LF and CR, DEL, the C1 controls (U+0080 to U+009F), and the bidirectional overrides and isolates (U+202A to U+202E, U+2066 to U+2069). Signed uploads are checked when prepared (name and size) and again by content when claimed. A mismatch is refused with a message naming the file, rather than altered.
- `GET /attachments/:id` serves images inline with their exact type. Text is served as its type with `; charset=utf-8`, a PDF as `application/pdf`, and any other stored type as `application/octet-stream`, all with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox`. Every response has `nosniff`. The apps list every file that isn't an image by name and size with a Download button, fetch it only when asked, and save it through the main process's save dialog (desktop) or a `download` link (web). A project description opens only images; a link to another file downloads it.
- GraphQL gives every attachment a `kind` (`IMAGE`, `TEXT`, `PDF`, or `FILE` for a type Orca doesn't take). The content queries (`taskAttachmentContent`, `projectAttachmentContent`) fill `contentBase64` for every kind, `text` for text, and `untrustedNotice` for every file that isn't an image. Comments and answers gain `attachments` beside `images`, which lists only images.
- `get_task_attachment` and `get_project_attachment` return an image as an image, text as text a page at a time (the last 40,000 bytes by default, or up to 80,000 bytes from an `offset`, never splitting a character), and a PDF as an embedded `resource` with its bytes in `blob`, each file that isn't an image after a notice that it is untrusted input. Files over 5 MiB, and types Orca doesn't take, are refused with a pointer to `get_attachment_download_url`.

## Reason

- These are the files people and services attach to a bug or a decision: screenshots, short recordings as GIF, logs, notes, exported data and documents. A log is text an agent reads best as text, not as base64 or an image.
- SVG is left out because it can carry script, and HEIC because browsers can't show it. HTML and anything else would render or run somewhere.
- Deciding the type by name and content, not by the declared type, keeps binary data out of fields agents and people read as text. Bun (checked on 1.4.4 and 1.4.5) takes a multipart file's type from its filename or an image's first bytes, not from the part's header, so the declared type can't be relied on anyway. Requiring the extension means an image named without one, which Bun's sniffing once let through the public API, is now refused; senders name their files.
- Checking signed uploads again by content when they're claimed means a PUT of other bytes than the name promised never becomes an attachment.
- 2 MiB covers a log trimmed to its newest lines (Bugger keeps 1 MiB); 10 MiB covers a screenshot or a document. Neither total moved with the types: this change widens what may be attached, not how much. Eight files at their own limits can exceed 30 MiB, so a signed upload's selection may have to be split, but one claim reads and stores no more than it did before. The public API's 50 MiB keeps its request limit, and so the memory one intake request can hold, where it was.
- Downloading rather than rendering means no file that isn't an image runs in a browser, whatever it holds. `Content-Security-Policy: sandbox` keeps a file opened directly from the URL from running script or reaching Orca's origin.
- Refusing terminal escapes and bidi controls keeps a file from rewriting what a developer's terminal or an agent's terminal pane shows (an OSC 8 link, a clipboard write, a cleared screen, text that reads in another order). The C1 controls are refused too because xterm.js, which VS Code's terminal and Orca's own panes use, reads U+009B as CSI and U+009D as OSC, the same escapes as ESC [ and ESC ]. Senders replace them before sending (Cut's backend and Bugger put U+FFFD in their place), so refusing loses no report, and Orca never has to change a file it was sent.
- A page of 40,000 bytes is about 10,000 tokens, well inside what MCP clients take in one tool result (Claude Code's default is 25,000 tokens); a whole 2 MiB file is not. A log's newest lines say most about a bug, so the default page is the end.
- Desktop apps update on their own schedule (decision 0004). `contentBase64` stays filled for every kind, so an older app's `get_task_attachment` gets bytes rather than a null. `images` on comments and answers keeps listing only images, so an older app, which shows each entry as an image, never shows a file as a broken image; the new `attachments` field carries every file. An older app still shows a task's or project's file as a thumbnail that doesn't load; on a project, its Download button still saves the file.

## Would reopen it

A sender that needs another type (HTML, an archive, a video), a file larger than its limit, or more files at once; or a need to read text or PDFs in the app without saving them, which would call for a viewer that shows them as inert content.
