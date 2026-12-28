# 0025: The task link page opens the app or the web app by the reader's saved choice

- **Date:** 2026-12-19
- **Status:** accepted; the web app's address comes from `ORCA_APP_URL`, as in 0010, since 2026-12-28 (it was a setting of its own, `WEB_APP_URL`, which production never had)

## Context

A PR's task link opens `GET /tasks/:displayId` on orca-api, which hands the ID to the desktop app (`orca://task/ID`) or the web app (`ORCA_APP_URL/?task=ID`). The page sent every Mac without a touchscreen straight to `orca://`, guessing that a Mac has the desktop app. A page can't tell whether the app is installed, or whether the reader wants it: a work Mac may only use the web app.

## Decision

The page never guesses. The first visit shows both buttons and a "Remember my choice in this browser" tick. With the tick on, the button pressed saves `app` or `web` in that browser's `localStorage` on orca-api's origin. Later visits open a saved app choice at once, since `orca://` leaves the page on screen, and a saved web choice after a 1.5 second pause that shows "Choose again", starting once the tab is shown so a tab opened in the background doesn't skip it. "Choose again" clears the choice and cancels the pending redirect, and any key or pointer press, or either button, cancels it too, so a keyboard user can stop it. A Back that lands on the page doesn't redirect again. A saved `web` with no `ORCA_APP_URL` is ignored. The page still shows no task data and looks nothing up.

## Reason

- The reader knows which app they want; the page doesn't. Remembering per browser lets one person's work Mac open the web app while their own Mac opens the desktop app.
- The pause is how the reader changes a saved web choice. A redirect made while the page loads replaces the page in the history, and Chrome skips entries the reader never interacted with, so Back from the web app never returns to the link page.
- `localStorage` keeps the choice out of the server, which has no signed-in reader on this page to store it against.
- Without JavaScript, or with storage blocked, the buttons still work and nothing is remembered.

## Would reopen it

A way for the page to know the reader (a sign-in on orca-api's origin), a choice that should follow a person across browsers, a web app that can hand off to the desktop app itself, or a place in the web app to change the choice, which would remove the need for the pause (a screen reader in browse mode doesn't pass its keys to the page, so it can't cancel the pause).
