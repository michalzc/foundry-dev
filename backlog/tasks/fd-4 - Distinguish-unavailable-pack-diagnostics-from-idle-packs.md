---
id: FD-4
title: Distinguish unavailable pack diagnostics from idle packs
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:16Z'
updated_date: '2026-12-27T17:28:30Z'
field_updated_at:
  status: '2026-12-27T17:11:28.954Z'
  assignee: '2026-12-27T17:04:22.284Z'
  content: '2026-12-27T17:28:30.881Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - tools/packs-in-use.mjs
  - tools/packs-in-use.test.mjs
  - tests/default.nix
  - README.md
ordinal: 4000
workflow_history:
  - at: '2026-12-27T00:13:17Z'
    status: To Do
  - at: '2026-12-27T17:04:22Z'
    from: To Do
    status: In Progress
  - at: '2026-12-27T17:11:28Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Consumers need to decide whether deletion is safe when process inspection is unavailable. Add machine-readable results to foundry-packs-in-use.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Tests distinguish held packs by name, idle packs, missing directory and unavailable process inspection.
- [x] #2 Legacy invocation retains messages and exit behavior. Document how callers distinguish a missing executable and the race after inspection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add --json <packs-directory> to tools/packs-in-use.mjs, test-first through the CLI: in-use, idle, missing, unavailable.
2. Make the JSON scan strict: a failure that could hide an open pack becomes unavailable. Keep the legacy scan lenient.
3. Pin legacy messages and exit codes in tests; cover the wrapper in tests/default.nix.
4. Document results, missing executable and the race in README.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
JSON statuses: idle and missing (exit 0), in-use (1), unavailable (3). Wrong usage exits 2 without JSON. The JSON scan throws on any failure that could hide an open pack and reads /proc/locks, so it also sees packs locked by processes of other users. The plain check keeps its lenient scan, usage and help text.

Review fixes, all for --json only:
- Packs are found at any depth, following links, and named by their path below the argument (the argument itself is '.'). A linked pack has its entry's name, not its target's.
- Outside the host's PID namespace the status is unavailable. The host's is recognised by its fixed inode, PROC_PID_INIT_INO in Linux's include/linux/proc_ns.h. The Nix checks expect unavailable in the build sandbox.
- A pack whose LOCK was deleted while open is in-use.
- --help describes --json; the plain check's other output is unchanged.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
foundry-packs-in-use --json <packs-directory> prints one object that tells held packs, idle packs, a missing directory and an unavailable check apart. It finds packs at any depth and packs deleted while open, and reports unavailable from inside a container or sandbox with its own PID namespace. Tests pin the plain messages and exit codes. README.md tells callers how to handle a missing or older executable and a world opened after the check. Verified with the Node tests and nix flake check. Limits: a Foundry on another machine or in a virtual machine sharing the directory is not seen, one in a container may be missed, and so is a deleted pack held by another user's process.
<!-- SECTION:FINAL_SUMMARY:END -->
