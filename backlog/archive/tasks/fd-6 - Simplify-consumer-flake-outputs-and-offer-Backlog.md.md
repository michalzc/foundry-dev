---
id: FD-6
title: Simplify consumer flake outputs and offer Backlog.md
status: To Do
assignee: []
created_date: '2026-12-27T00:13:19Z'
updated_date: '2026-12-28T20:14:01Z'
field_updated_at:
  content: '2026-12-28T20:14:01.721Z'
  labels: '2026-12-28T20:14:01.721Z'
labels:
  - wontfix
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

## Comments

<!-- COMMENTS:BEGIN -->
author: claude
created: 2026-12-28T20:14:01Z

---

Closed as wontfix after review with the maintainer on 2026-12-28.

- Backlog.md opt-in already works without another input: `foundry-dev.packages.${system}.backlog-md` in `extraPackages`, used by four systems and the workspace.
- Custom commands, extra tools and ports already go through `mkFoundryEnvironment`.
- What remains is about 20 lines of output wiring per project. It has no logic, rarely changes and comes from the template. A helper would add a second public API with its own tests, docs and migrations, and hide which outputs a project exposes.

Reconsider if every project needs the same new output, for example `checks`.

---
<!-- COMMENTS:END -->
