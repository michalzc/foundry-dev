---
id: FD-2
title: Restrict browser tests to approved worlds
status: To Do
assignee: []
created_date: '2026-12-27T00:13:12Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.360Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 2000
workflow_history:
  - at: '2026-12-27T00:13:14Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

A session override can point a writing suite at an unintended world. Allow projects to list eligible world IDs.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An unlisted world is rejected before loading any suite even with FOUNDRY_WORLD set.
- [ ] #2 Tests cover an approved world, a rejected override and unchanged behavior without restrictions.
<!-- AC:END -->
