---
id: FD-7
title: Offer a versioned Foundry 14.371 archive preset
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:21Z'
updated_date: '2026-12-28T13:52:38Z'
field_updated_at:
  status: '2026-12-28T13:52:38.549Z'
  assignee: '2026-12-28T13:51:17.636Z'
  content: '2026-12-28T13:52:38.549Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - flake.nix
  - lib/foundry-archives.nix
  - templates/project/flake.nix
  - tests/default.nix
  - README.md
  - CLAUDE.md
ordinal: 7000
workflow_history:
  - at: '2026-12-27T00:13:23Z'
    status: To Do
  - at: '2026-12-28T13:51:17Z'
    from: To Do
    status: In Progress
  - at: '2026-12-28T13:52:38Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

The template uses 14.368 while four consumers repeat the same 14.371 hash. Demonstrate explicit version selection with a reusable preset.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The template selects 14.371 and resolves the same hash as current consumers without bundling licensed files.
- [x] #2 Tests cover an explicit version and hash override and continued support for existing archive declarations.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Export lib.foundryArchives, keyed by exact version, usable as the factory's foundry argument.
2. Select 14.371 in the project template; assert the version and hash on the package source.
3. Cover a preset override and an inline declaration in tests/default.nix.
4. Update README.md and CLAUDE.md; run nix fmt and both nix flake check commands.
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The flake exports lib.foundryArchives, a set of { version, sha256 } presets keyed by exact version, usable directly as the foundry argument of mkFoundryEnvironment. Its only entry is "14.371", with the hash the current consumers pin, and the project template selects it. There is no default version, the factory is unchanged and no archive is bundled.

The project-template check asserts the archive name and hash on the source of the resulting package. The new foundry-archives check covers a preset with version and hash overridden, a preset with only the hash overridden, and an inline declaration. README.md and CLAUDE.md describe presets, overrides and that consumers supply their licensed ZIP.

Verified: project-template failed on the 14.368 template first; foundry-archives fails when the package ignores the given hash; nix flake check and nix flake check --all-systems --no-build pass; neither check has the licensed archive in its derivation closure.
<!-- SECTION:FINAL_SUMMARY:END -->
