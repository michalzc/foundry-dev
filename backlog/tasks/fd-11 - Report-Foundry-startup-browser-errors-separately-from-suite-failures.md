---
id: FD-11
title: Report Foundry startup browser errors separately from suite failures
status: To Do
assignee: []
created_date: '2026-12-27T17:49:52Z'
labels:
  - needs-triage
milestone: m-0
dependencies: []
references:
  - tools/start-dev.mjs
  - tools/foundry-test.mjs
  - tools/foundry-test-page.mjs
priority: high
type: enhancement
ordinal: 11000
workflow_history:
  - at: '2026-12-27T17:49:53Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
During MYTH-101 verification on 2026-12-27, headless Foundry 14.371 logged a ReleaseData validation error in Setup and three ChatMessage initialization failures before `World ready:` in mythras-ng-test. The later Mythras smoke and interaction suites passed (10 and 185 checks), and the Centaur import itself produced no errors. A reviewer discovered the startup failures only by reading the launcher log afterwards.

`start-dev` already prints browser errors to stderr with a `[browser]` prefix. A caller running verification after startup needs to see these diagnostics without parsing a separate terminal log. FD-3 covers failures during a suite. This task covers the gap before readiness. Repairing individual worlds or their chat records is outside scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 After the world is ready, `start-dev test` reports startup console errors, uncaught exceptions and unhandled rejections separately from suite results in both text and JSON, even when all suites pass.
- [ ] #2 The report preserves the original error messages and distinguishes a clean startup from one with errors. A startup error is reported once per report, regardless of the number of suites.
- [ ] #3 Errors raised during a suite retain their existing attribution. A fresh launch does not inherit errors from a previous session.
- [ ] #4 Automated tests cover clean startup, startup errors followed by passing suites, and a distinct failure during a suite without requiring a licensed Foundry installation.
- [ ] #5 The README explains the startup capture window, how to read the report and how startup errors affect exit status and allowedErrors.
<!-- AC:END -->
