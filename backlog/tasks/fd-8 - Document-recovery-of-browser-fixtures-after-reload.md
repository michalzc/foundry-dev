---
id: FD-8
title: Document recovery of browser fixtures after reload
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:23Z'
updated_date: '2026-12-28T18:07:00Z'
field_updated_at:
  status: '2026-12-28T17:51:55.177Z'
  assignee: '2026-12-28T17:47:21.655Z'
  content: '2026-12-28T18:07:00.839Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - docs/examples/fixture-recovery/fixtures.mjs
  - docs/examples/fixture-recovery/smoke.mjs
  - docs/examples/fixture-recovery/recover.mjs
  - docs/live-verification.md
  - README.md
  - tests/default.nix
  - tools/fixture-recovery.test.mjs
ordinal: 8000
workflow_history:
  - at: '2026-12-27T00:13:24Z'
    status: To Do
  - at: '2026-12-28T17:47:21Z'
    author: '@claude'
    from: To Do
    status: In Progress
  - at: '2026-12-28T17:51:55Z'
    author: '@claude'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Adapt the OpenQuest practice of persisting IDs after each write so interrupted suites can clean up safely.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A worked example covers partial creation, reload, retry and removal of the recovery record only after confirmed cleanup.
- [x] #2 The example checks GM, world and system before writes and leaves unrelated documents untouched.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add docs/examples/fixture-recovery/: a helper that records each id in localStorage before the write, a suite that creates fixtures with it, and a recovery suite for use after a reload.
2. Test it through the real runSuite against a fake world that survives a reload: partial creation, reload, retry, wrong session, unrelated documents.
3. Describe it in docs/live-verification.md, link it from README.md, ship it in foundry-dev-docs, and run the Node and Nix checks.
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added a worked example in docs/examples/fixture-recovery/, shipped in foundry-dev-docs and described in docs/live-verification.md. Ids are recorded in localStorage before each write, so a reload cannot lose one (the 14.371 server keeps a given id with keepId). A recovery suite deletes only recorded documents and drops each id once a server query confirms that the document is gone. Cleanup waits for creations still on their way. Ready state, GM, world, system and generation are checked before every write. Verified with node --test (140 pass) and both nix flake check commands. Limits: tested against a fake world, not in a live Foundry; the runner reports a successful recovery as failed because recovered documents are missing afterwards; ids recorded shortly before the browser is stopped can be lost, because Chromium saves localStorage with a delay.
<!-- SECTION:FINAL_SUMMARY:END -->
