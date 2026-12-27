---
id: FD-4
title: Distinguish unavailable pack diagnostics from idle packs
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:16Z'
updated_date: '2026-12-27T17:04:22Z'
field_updated_at:
  content: '2026-12-27T17:04:22.284Z'
  status: '2026-12-27T17:04:22.284Z'
  assignee: '2026-12-27T17:04:22.284Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 4000
workflow_history:
  - at: '2026-12-27T00:13:17Z'
    status: To Do
  - at: '2026-12-27T17:04:22Z'
    from: To Do
    status: In Progress
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Consumers need to decide whether deletion is safe when process inspection is unavailable. Add machine-readable results to foundry-packs-in-use.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tests distinguish held packs by name, idle packs, missing directory and unavailable process inspection.
- [ ] #2 Legacy invocation retains messages and exit behavior. Document how callers distinguish a missing executable and the race after inspection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add --json <packs-directory> to tools/packs-in-use.mjs, test-first through the CLI: in-use, idle, missing, unavailable.
2. Make the JSON scan strict: a failure that could hide an open pack becomes unavailable. Keep the legacy scan lenient.
3. Pin legacy messages and exit codes in tests; cover the wrapper in tests/default.nix.
4. Document results, missing executable and the race in README.md.
<!-- SECTION:PLAN:END -->
