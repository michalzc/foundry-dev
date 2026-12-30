---
id: FD-17
title: Publish the shared Backlog.md rules in docs/backlog.md
status: To Do
assignee: []
created_date: '2026-12-30T20:47:18Z'
labels:
  - ready-for-agent
milestone: m-1
dependencies: []
type: docs
ordinal: 17000
workflow_history:
  - at: '2026-12-30T20:47:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Every project describes its use of Backlog.md in full, and the descriptions have drifted apart. The shell already links `docs/` into consuming projects as `foundry-dev-docs/`, so one file here can replace them and stay pinned together with the packaged `backlog` version.

The rules to publish are the numbered list in Workspace .::doc-3 (`../foundry-projects-workspace/backlog/docs/`). This repository is public: write "the workspace" and use neutral example names instead of naming other projects.

`AGENTS.md` here holds only the Backlog.md block, so agents that do not read `CLAUDE.md` miss the project guidance.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `docs/backlog.md` states every shared rule of Workspace .::doc-3 and names no consuming project
- [ ] #2 `docs/backlog.md` has an adoption checklist: add the package, run `backlog init` with a task prefix, add the two local files, mount the project in a workspace
- [ ] #3 The Nix check of the shell links confirms that `foundry-dev-docs/backlog.md` exists
- [ ] #4 README.md points to `docs/backlog.md` where it describes the Backlog.md package
- [ ] #5 `AGENTS.md` holds the project guidance and the only Backlog.md block; `CLAUDE.md` contains `@AGENTS.md` and anything specific to Claude
- [ ] #6 `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md` point to `docs/backlog.md` and keep only local differences
- [ ] #7 No Done task has a triage label, and every open task has a type
- [ ] #8 The milestone "Development Tooling Consolidation — 2026-12" is archived first, then its Done tasks
<!-- AC:END -->
