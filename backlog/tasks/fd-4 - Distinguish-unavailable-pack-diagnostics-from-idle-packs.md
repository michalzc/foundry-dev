---
id: FD-4
title: Distinguish unavailable pack diagnostics from idle packs
status: To Do
assignee: []
created_date: '2026-12-27T00:13:16Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.391Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 4000
workflow_history:
  - at: '2026-12-27T00:13:17Z'
    status: To Do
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
