# 0011: The page scrolls, not a box inside it

- **Date:** 2026-12-13
- **Status:** accepted, with the desktop decision queue exception in [0033](0033-decision-queue-reading.md)

## Context

The app shell was a full-height box with its content in an inner `overflow-y-auto` area. On a phone that inner scroller sometimes caught a swipe and wouldn't move, the browser's bars never collapsed, and the strips around the app (under the status bar, the notch and Safari's bottom bar, and in an overscroll) showed the page's default white in both themes.

## Decision

In every layout, phone, browser and desktop app, the document is the one vertical scroller. The page header, the desktop sidebar and the desktop app's terminal stay in place by being `sticky`. `<html>` carries the theme's background and `color-scheme`, and the `theme-color` meta tags follow the theme. Phone tabs and the decision answer control are fixed over the document and reserve space at the bottom of the document. The page is held still while a dialog or the narrow desktop sidebar drawer is open.

When a task section moves between layouts, the focused editor keeps its draft and selection. If the field moves outside the area between the sticky header and footer, the document scrolls it back into view.

## Reason

The browser's own scrolling is what phones are built around: it collapses the address bar, bounces and restores position on back and forward. One layout for every screen keeps one set of rules to test, and the page background is the only thing a browser paints outside the app.

## Would reopen it

A view that needs several panes scrolling independently side by side, which sticky positioning can't give.
