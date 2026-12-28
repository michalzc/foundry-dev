---
id: FD-5
title: Demonstrate isolated verification of code and compendia
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:17Z'
updated_date: '2026-12-28T00:42:33Z'
field_updated_at:
  content: '2026-12-28T00:42:33.288Z'
  status: '2026-12-28T00:42:33.288Z'
  assignee: '2026-12-28T00:42:33.288Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 5000
workflow_history:
  - at: '2026-12-27T00:13:19Z'
    status: To Do
  - at: '2026-12-28T00:42:33Z'
    author: '@claude'
    from: To Do
    status: In Progress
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add a standalone example script and README guidance for isolated code/pack builds and manifest-path verification.
2. Test manifest verification, temporary-directory cleanup on success and failure, and untouched seeded live output with Node tests.
3. Run Node tests and Nix flake checks, then review, commit and finish FD-5.
<!-- SECTION:PLAN:END -->
