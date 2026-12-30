---
id: FD-16
title: >-
  Document HUD refresh, dialog lifecycle and canvas teardown in the Foundry 14
  notes
status: To Do
assignee: []
created_date: '2026-12-30T19:48:42Z'
updated_date: '2026-12-30T19:48:48Z'
field_updated_at:
  labels: '2026-12-30T19:48:48.913Z'
labels:
  - ready-for-agent
dependencies: []
ordinal: 16000
workflow_history:
  - at: '2026-12-30T19:48:44Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Work on OpenQuest OQ-63 established general Foundry 14.371 behaviour that `docs/foundry-14-notes.md` does not have yet. The OpenQuest notes hold the first point only as a workaround reference and should link here once it is written. Starting points, to be checked against the sources:

- Token HUD: every change of the token actor, its effects and its items, also on an unlinked token, reaches `TokenDocument#_onRelatedUpdate`, which renders an open HUD (`client/documents/token.mjs:3848`; callers at 3766-3804, `client/documents/actor.mjs:718-785`).
- ApplicationV2 title: it is set on the first render only; `DocumentSheetV2#_configureRenderOptions` updates it after a rename (`client/applications/api/document-sheet.mjs:142-149`), other applications must do so themselves.
- ApplicationV2 closing: `rendered` is false during the closing animation, and the end of `close` removes whatever `foundry.applications.instances` holds under that id. A second application opened with the same id meanwhile loses its registration, so await the close first (`client/applications/api/application.mjs`, `#close`).
- Canvas: viewing another scene while animations run (scrolling texts of new effects) throws from PIXI once the canvas is gone. `CanvasAnimation.animations` keeps unnamed animations under symbols, so `Object.keys` misses them; use `Reflect.ownKeys` (`client/canvas/animation/canvas-animation.mjs:104`).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The Tokens, ApplicationV2 and, for the canvas point, a fitting section of docs/foundry-14-notes.md state each point with source references checked against 14.371.
- [ ] #2 Points confirmed only by reading the sources are marked as such; the closing and canvas points name the live observation in oq-dev (OQ-63).
- [ ] #3 The notes stay free of system-specific names other than as evidence.
<!-- AC:END -->
