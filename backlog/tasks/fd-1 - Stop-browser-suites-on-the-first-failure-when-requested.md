---
id: FD-1
title: Stop browser suites on the first failure when requested
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:10Z'
updated_date: '2026-12-27T17:08:32Z'
field_updated_at:
  status: '2026-12-27T17:08:32.054Z'
  assignee: '2026-12-27T17:03:54.182Z'
  content: '2026-12-27T17:08:32.054Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - tools/foundry-test.mjs
  - tools/start-dev.mjs
  - tools/foundry-test.test.mjs
  - README.md
  - docs/live-verification.md
ordinal: 1000
workflow_history:
  - at: '2026-12-27T00:13:12Z'
    status: To Do
  - at: '2026-12-27T17:03:54Z'
    from: To Do
    status: In Progress
  - at: '2026-12-27T17:08:32Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

D6 launches each suite separately to avoid further writes after a failed audit. Offer this behavior through start-dev test --fail-fast.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Assertion, audit and teardown failures each leave later suites not-run in JSON and return failure.
- [x] #2 Without the flag ordinary failures still allow later suites. Transport loss or uncertain cleanup always stops execution.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Test through testSession: assertion, audit and teardown failures with --fail-fast leave later suites not-run in JSON and exit 1; without it later suites run.
2. Parse --fail-fast in testArguments and stop the loop after a failed suite.
3. Update TEST_USAGE, README.md and docs/live-verification.md.
4. Run the Node tests and nix flake check.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The flag stops after any suite with status failed, including thrown errors, console errors and suites without checks. Skipped checks do not stop the run. A fail-fast stop adds no error to the report; the not-run entries show it. Transport loss and unconfirmed cleanup already stopped the run; a session-level test for a failed comparison was added.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added start-dev test --fail-fast: after a failed suite (assertion, audit or teardown) the later suites stay not-run in JSON and the exit code is 1. The default is unchanged, and lost transport or unconfirmed cleanup still always stops. Verified with 72 passing Node tests (esbuild on PATH) and nix flake check on x86_64-linux; not run against a live Foundry.
<!-- SECTION:FINAL_SUMMARY:END -->
