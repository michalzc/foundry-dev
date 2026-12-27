---
id: FD-1
title: Stop browser suites on the first failure when requested
status: To Do
assignee: []
created_date: '2026-12-27T00:13:10Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.342Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 1000
workflow_history:
  - at: '2026-12-27T00:13:12Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

D6 launches each suite separately to avoid further writes after a failed audit. Offer this behavior through start-dev test --fail-fast.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Assertion, audit and teardown failures each leave later suites not-run in JSON and return failure.
- [ ] #2 Without the flag ordinary failures still allow later suites. Transport loss or uncertain cleanup always stops execution.
<!-- AC:END -->
