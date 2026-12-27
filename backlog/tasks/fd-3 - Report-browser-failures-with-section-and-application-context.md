---
id: FD-3
title: Report browser failures with section and application context
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:14Z'
updated_date: '2026-12-27T17:28:30Z'
field_updated_at:
  status: '2026-12-27T17:07:28.190Z'
  assignee: '2026-12-27T17:04:41.241Z'
  content: '2026-12-27T17:28:30.800Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - tools/foundry-test-page.mjs
  - tools/foundry-test.mjs
  - tools/foundry-test.test.mjs
  - README.md
  - docs/live-verification.md
ordinal: 3000
workflow_history:
  - at: '2026-12-27T00:13:15Z'
    status: To Do
  - at: '2026-12-27T17:04:41Z'
    from: To Do
    status: In Progress
  - at: '2026-12-27T17:07:28Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Mythras identifies where an asynchronous browser error occurred. Let suites identify the active section and report open apps and tabs on failure.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A failing fixture reports section, application and active tab in text and JSON.
- [x] #2 Missing context and teardown errors preserve the original error. Existing suites still run unchanged.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add a section(name, run) suite helper and capture context (section, open applications, active tabs) in runSuite when a check fails, an error is recorded, or an error leaves until or a section.
2. JSON: add `context` to failed checks and an `errorContexts` list parallel to `errors`; leave existing fields as they are.
3. Print the context below each failure in text output.
4. Cover missing context, suites without sections and teardown errors with tests at the existing runSuite and testSession seams.
5. Update README.md and docs/live-verification.md, then run Node tests and nix flake check.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
- `errors` stays a list of strings, so contexts are in a parallel `errorContexts`. Failed checks get an optional `context`.
- Context is captured when a check fails or an error is logged, and when an error leaves `until` or a section. A suite that closes its windows in `finally` therefore still reports them.
- Frameless applications that were open before the suite (sidebar, HUD, navigation) are left out.

Review fixes:
- A failed defer task has its context in the new cleanupContexts, parallel to cleanup (null for everything else). errorContexts is now always as long as errors.
- section() and the end of the suite let one timer pass before moving on, so a rejection left floating is attributed to where it started. Checked in Chromium that the event arrives before that timer.
- An error object is matched to its context by identity, also when it is logged. A thrown primitive is remembered only until the next check, section, until or defer task.
- The sidebar's own late token directory is exempt in contexts as in the cleanup comparison.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Suites can name their parts with `section(name, run)`. `start-dev test` reports the section, open windows and active tabs of each failure, in text and in JSON: `context` on failed checks, `errorContexts` beside `errors`, and `cleanupContexts` beside `cleanup` for failed teardown tasks. Existing fields are unchanged, and output without a section or window is as before.

Verified with the Node tests (bundling tests included) and `nix flake check`. Not verified in a live Foundry session: the tests use a fake page. Legacy ApplicationV1 windows are not listed, which README.md and docs/live-verification.md state.
<!-- SECTION:FINAL_SUMMARY:END -->
