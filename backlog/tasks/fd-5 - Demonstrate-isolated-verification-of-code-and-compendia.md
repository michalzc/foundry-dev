---
id: FD-5
title: Demonstrate isolated verification of code and compendia
status: To Do
assignee: []
created_date: '2026-12-27T00:13:17Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.405Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 5000
workflow_history:
  - at: '2026-12-27T00:13:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Use Mythras as a model for checking a build while a world is open. Provide a runnable example adaptable to npm and Yarn.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The example compiles code and packs in temporary output and verifies declared manifest paths.
- [ ] #2 Missing assets fail verification. Both success and failure remove temporary output and leave seeded live files untouched.
<!-- AC:END -->
