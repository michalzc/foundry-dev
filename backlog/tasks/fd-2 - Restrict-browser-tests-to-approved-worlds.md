---
id: FD-2
title: Restrict browser tests to approved worlds
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:12Z'
updated_date: '2026-12-27T17:07:12Z'
field_updated_at:
  status: '2026-12-27T17:07:12.822Z'
  assignee: '2026-12-27T17:03:56.187Z'
  content: '2026-12-27T17:07:12.822Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - lib/mk-foundry-environment.nix
  - tools/foundry-test.mjs
  - tools/foundry-test.test.mjs
  - tests/default.nix
  - README.md
  - docs/live-verification.md
ordinal: 2000
workflow_history:
  - at: '2026-12-27T00:13:14Z'
    status: To Do
  - at: '2026-12-27T17:03:56Z'
    from: To Do
    status: In Progress
  - at: '2026-12-27T17:07:12Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

A session override can point a writing suite at an unintended world. Allow projects to list eligible world IDs.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An unlisted world is rejected before loading any suite even with FOUNDRY_WORLD set.
- [x] #2 Tests cover an approved world, a rejected override and unchanged behavior without restrictions.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Runner test (testSession seam): approved world, rejected override, no restriction; then refuse in testSession from the session state, before bundling.
2. development-config checks for allowedWorlds; then validate and pass it on in testSettings.
3. README and docs/live-verification.md.
4. Node tests, nix flake check, nix fmt.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The check uses the world recorded by the running session (its FOUNDRY_WORLD or worldId), not the environment of the test command. runSuite already refuses a tab in another world than the session's. The list may omit worldId; suites are then refused in the default world.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added development.test.allowedWorlds: null (default, no restriction) or a nonempty list of world id slugs, validated in Nix. start-dev test exits 1 with "No suite was run" before bundling when the session's world is not listed. A runner test covers approved worlds, a rejected override and no restriction; development-config covers validation and pass-through. Verified with all Node tests and nix flake check (x86_64-linux), against a mock browser, not a live Foundry.
<!-- SECTION:FINAL_SUMMARY:END -->
