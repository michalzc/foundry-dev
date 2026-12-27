---
id: FD-3
title: Report browser failures with section and application context
status: To Do
assignee: []
created_date: '2026-12-27T00:13:14Z'
updated_date: '2026-12-27T00:20:33Z'
field_updated_at:
  content: '2026-12-27T00:20:33.377Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
ordinal: 3000
workflow_history:
  - at: '2026-12-27T00:13:15Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Mythras identifies where an asynchronous browser error occurred. Let suites identify the active section and report open apps and tabs on failure.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A failing fixture reports section, application and active tab in text and JSON.
- [ ] #2 Missing context and teardown errors preserve the original error. Existing suites still run unchanged.
<!-- AC:END -->
