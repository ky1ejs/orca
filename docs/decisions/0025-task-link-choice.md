# 0025: The task link page opens the app or the web app by the reader's saved choice

- **Date:** 2026-12-19
- **Status:** accepted

## Context

A PR's task link opens `GET /tasks/:displayId` on orca-api, which hands the ID to the desktop app (`orca://task/ID`) or the web app (`WEB_APP_URL/?task=ID`). The page sent every Mac without a touchscreen straight to `orca://`, guessing that a Mac has the desktop app. A page can't tell whether the app is installed, or whether the reader wants it: a work Mac may only use the web app.

## Decision

The page never guesses. The first visit shows both buttons and a "Remember my choice in this browser" tick. With the tick on, the button pressed saves `app` or `web` in that browser's `localStorage` on orca-api's origin, and later visits open it straight away. A small "Choose again" link on the page clears it, and the page skips the redirect when the reader comes back to it with Back, so the link stays reachable after a saved web choice. A saved `web` with no `WEB_APP_URL` is ignored. The page still shows no task data and looks nothing up.

## Reason

- The reader knows which app they want; the page doesn't. Remembering per browser lets one person's work Mac open the web app while their own Mac opens the desktop app.
- `localStorage` keeps the choice out of the server, which has no signed-in reader on this page to store it against.
- Without JavaScript, or with storage blocked, the buttons still work and nothing is remembered.

## Would reopen it

A way for the page to know the reader (a sign-in on orca-api's origin), a choice that should follow a person across browsers, or a web app that can hand off to the desktop app itself.
