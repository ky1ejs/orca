# 0032: One component layer on Fathom

- **Date:** 2026-12-28
- **Status:** accepted

## Context

Orca's feature views repeat button and field styling. Keyboard interactions and error states can drift between views when each one implements its own controls.

## Decision

Use `web/src/renderer/components/ui/` for shared controls. They use Fathom's semantic tokens and take display values and callbacks from their callers. Feature views adopt the controls as they are redesigned. The development component gallery at `/e2e/component-gallery/` shows them in both themes. Browser tests check the keyboard interactions and compare the gallery at desktop and phone widths.

A collapsible `SectionHeading` takes a stable storage key scoped to its view or record. `Dialog` uses the browser’s modal focus behavior so it can keep background controls inert and restore focus to the opener.

## Reason

Common styles and interactions have one implementation and can be tested on their own.

## Would reopen it

A supported interaction or platform cannot be accommodated by the shared controls.
