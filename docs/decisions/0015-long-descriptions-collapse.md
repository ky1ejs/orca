# 0015: Long descriptions collapse behind Show more, not tabs

- **Date:** 2026-12-13
- **Status:** accepted

## Context

Project, initiative and task pages show their description above the page's real content (a project's tasks, an initiative's projects, a task's sub-tasks and terminal), and a decision page shows its background above its options. Agents write long Markdown descriptions, so the content under them ended up several screens down. A tabbed layout (description in one tab, content in another) and a Show more button were both on the table.

## Decision

Every entity page renders its description in `shared/CollapsibleContent.tsx`. Text more than 6rem taller than the limit shows as its first 18rem (12rem below 768px), faded at the cut, with a Show more button under it. Shorter text shows in full with no button. Tabbing to a link below the cut opens it. Project and initiative list cards show the description as plain text (`utils/markdownPreview.ts`), not raw Markdown.

On task pages, ORCA-236 places pull requests and properties beside the description. A task description of up to 900 words shows in full. The word count uses locale-aware segmentation or estimates text length for unspaced scripts on older browsers. A longer one that has enough content below the cut shows up to 32rem (24rem below 768px) until the reader chooses Show more. The limits for project and initiative descriptions and decision backgrounds stay as above.

## Reason

- A short description, the usual case, costs nothing: no button and no extra click, where tabs would hide even a two-line description behind one.
- The page keeps one layout, so the page still scrolls as one (see [0011](0011-the-page-scrolls.md)) and the task page's existing Graph tab doesn't gain a second row of tabs.
- The start of a description, which carries its goal, stays in view next to the content it describes.

## Would reopen it

A page that needs the full description and its content side by side, or descriptions so long that even the opened text is hard to move around in (which would call for an outline or a separate tab).
