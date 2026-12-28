---
id: FD-5
title: Demonstrate isolated verification of code and compendia
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:17Z'
updated_date: '2026-12-28T00:57:14Z'
field_updated_at:
  status: '2026-12-28T00:56:44.857Z'
  assignee: '2026-12-28T00:42:33.288Z'
  content: '2026-12-28T00:57:14.131Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - CLAUDE.md
  - README.md
  - docs/examples/verify-build.mjs
  - docs/live-verification.md
  - tests/default.nix
  - tools/verify-build.test.mjs
ordinal: 5000
workflow_history:
  - at: '2026-12-27T00:13:19Z'
    status: To Do
  - at: '2026-12-28T00:42:33Z'
    author: '@claude'
    from: To Do
    status: In Progress
  - at: '2026-12-28T00:56:44Z'
    author: '@claude'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Use Mythras as a model for checking a build while a world is open. Provide a runnable example adaptable to npm and Yarn.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The example compiles code and packs in temporary output and verifies declared manifest paths.
- [x] #2 Missing assets fail verification. Both success and failure remove temporary output and leave seeded live files untouched.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add a standalone example script and README guidance for isolated code/pack builds and manifest-path verification.
2. Test manifest verification, temporary-directory cleanup on success and failure, and untouched seeded live output with Node tests.
3. Run Node tests and Nix flake checks, then review, commit and finish FD-5.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Added docs/examples/verify-build.mjs and documented it in README.md and docs/live-verification.md. The example builds code with the local Vite executable into a temporary directory, compiles pack sources there with @foundryvtt/foundryvtt-cli compilePack, verifies manifest paths (including package-local images and namespace prefixes), rejects escaping symlinks, and removes the temporary directory on success and failure. Nix runtime tests read the example through VERIFY_BUILD_EXAMPLE; the docs-store check asserts the example ships. Review fixes ensure pack destinations are validated before compilation and manifest symlinks and wrong namespaces are rejected.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added a runnable isolated build verification example at docs/examples/verify-build.mjs, linked from README.md and docs/live-verification.md and shipped in foundry-dev-docs. It builds code and compiles packs in temporary output, verifies manifest-declared files, pack directories and package-local image assets with namespace and symlink checks, and cleans up temporary output on success and failure while leaving live output untouched. tools/verify-build.test.mjs covers valid and invalid manifests, missing assets, namespaces, symlink escapes, build failures and isolation. Verified with node --test tools/verify-build.test.mjs (13/13), nix flake check (99 runtime tests with esbuild and all integration checks), nix flake check --all-systems --no-build, and a disposable fixture using real Vite 8.2.1 and @foundryvtt/foundryvtt-cli via npm. Limits: the example calls node_modules/.bin/vite (not Yarn Plug'n'Play), projects adapt the code build and pack source directory, and D6/OQ pilots remain FLD-49 and OQ-112.
<!-- SECTION:FINAL_SUMMARY:END -->
