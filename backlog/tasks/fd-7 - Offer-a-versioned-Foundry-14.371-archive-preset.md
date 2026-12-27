---
id: FD-7
title: Offer a versioned Foundry 14.371 archive preset
status: To Do
assignee: []
created_date: '2026-12-27T00:13:21Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.434Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 7000
workflow_history:
  - at: '2026-12-27T00:13:23Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

The template uses 14.368 while four consumers repeat the same 14.371 hash. Demonstrate explicit version selection with a reusable preset.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The template selects 14.371 and resolves the same hash as current consumers without bundling licensed files.
- [ ] #2 Tests cover an explicit version and hash override and continued support for existing archive declarations.
<!-- AC:END -->
