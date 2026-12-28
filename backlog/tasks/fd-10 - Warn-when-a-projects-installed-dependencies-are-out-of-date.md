---
id: FD-10
title: Warn when a project's installed dependencies are out of date
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T15:39:05Z'
updated_date: '2026-12-28T17:42:13Z'
field_updated_at:
  status: '2026-12-28T17:35:52.717Z'
  assignee: '2026-12-28T17:31:41.103Z'
  content: '2026-12-28T17:42:13.540Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - lib/mk-foundry-environment.nix
  - tools/outdated-dependencies.mjs
  - tools/outdated-dependencies.test.mjs
  - tests/default.nix
  - README.md
  - CLAUDE.md
type: feature
ordinal: 10000
workflow_history:
  - at: '2026-12-27T15:39:07Z'
    status: To Do
  - at: '2026-12-28T17:31:41Z'
    from: To Do
    status: In Progress
  - at: '2026-12-28T17:35:52Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4, 5]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Outdated installs disable project guardrails without any sign of it. On 2026-12-27, flexible-d6 lacked its pre-commit hook against commits to `master`, because `node_modules` predated the `prepare` script that installs it. In ewhen08x, `npm run lint` failed because ESLint and Stylelint had been added after the last install.

The shell hook in `lib/mk-foundry-environment.nix` runs in all four systems, so one warning there covers them. flexible-d6 and ewhen08x use npm; mythras-ng and oq-system use Yarn 1.

Git does not preserve file times: switching branches can make an unchanged lock file look new. Comparing contents with what the package manager records in `node_modules` avoids false warnings.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Entering a shell whose npm or Yarn lock file changed after the last install prints one warning that names the install command
- [x] #2 A project with current dependencies, or without a package lock file, gets no warning
- [x] #3 The warning never installs anything and never stops the shell from opening
- [x] #4 Checks cover npm and Yarn 1, a missing node_modules, and a project path with spaces
- [x] #5 README describes the warning
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. tools/outdated-dependencies.mjs: compare package-lock.json with node_modules/.package-lock.json and yarn.lock (v1) with node_modules/.yarn-integrity, by content. Print one line naming the install command, or nothing.
2. Run it at the end of the shell hook, after the project shellHook, so a hook that installs dependencies causes no false warning. Its failure never stops the shell.
3. Tests at two seams: the tool as a process (node --test, records copied from real npm and Yarn runs) and the sourced shell hook (Nix check, with real npm and Yarn offline).
4. README.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Review fixes: a lock file the tool cannot judge no longer hides an outdated yarn.lock, and the hook keeps the project hook variables. Known limits, in README: new optional npm packages are not reported, and npm link or npm install --no-save cause the warning. Not in README: yarn install --frozen-lockfile with an unused yarn.lock entry, and npm --install-strategy=linked, also cause it.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The shell hook runs tools/outdated-dependencies.mjs after the project shellHook. It compares package-lock.json (npm 7+) or yarn.lock (Yarn 1) with the record in node_modules and prints one warning naming the install command. It installs nothing, and its failure does not stop the shell.

Verified by nix flake check: the foundry-13 and foundry-14 checks source the hook in a path with spaces after real offline npm and Yarn installs, with a current install, a changed lock file and missing node_modules. The four consuming projects, all current, got no warning.

Limitation: a package.json change that leaves the lock file unchanged, such as a new prepare script, gives no warning.
<!-- SECTION:FINAL_SUMMARY:END -->
