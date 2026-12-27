---
id: FD-6
title: Simplify consumer flake outputs and offer Backlog.md
status: To Do
assignee: []
created_date: '2026-12-27T00:13:19Z'
updated_date: '2026-12-27T14:47:45Z'
field_updated_at:
  content: '2026-12-27T14:47:45.375Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 6000
workflow_history:
  - at: '2026-12-27T00:13:21Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Four systems repeat shell, app, package and formatter definitions. Offer an optional helper for them. Backlog.md is already packaged here as `packages.<system>.backlog-md`, so the helper only needs a way to include it.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A minimal consumer exposes the expected outputs and can opt into Backlog.md without declaring another input.
- [ ] #2 A custom consumer retains build and watch commands, extra tools and ports. Existing low-level callers still evaluate.
<!-- AC:END -->
