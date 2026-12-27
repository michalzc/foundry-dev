---
id: FD-10
title: Warn when a project's installed dependencies are out of date
status: To Do
assignee: []
created_date: '2026-12-27T15:39:05Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
type: feature
ordinal: 10000
workflow_history:
  - at: '2026-12-27T15:39:07Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Outdated installs disable project guardrails without any sign of it. On 2026-12-27, flexible-d6 lacked its pre-commit hook against commits to `master`, because `node_modules` predated the `prepare` script that installs it. In ewhen08x, `npm run lint` failed because ESLint and Stylelint had been added after the last install.

The shell hook in `lib/mk-foundry-environment.nix` runs in all four systems, so one warning there covers them. flexible-d6 and ewhen08x use npm; mythras-ng and oq-system use Yarn 1.

Git does not preserve file times: switching branches can make an unchanged lock file look new. Comparing contents with what the package manager records in `node_modules` avoids false warnings.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Entering a shell whose npm or Yarn lock file changed after the last install prints one warning that names the install command
- [ ] #2 A project with current dependencies, or without a package lock file, gets no warning
- [ ] #3 The warning never installs anything and never stops the shell from opening
- [ ] #4 Checks cover npm and Yarn 1, a missing node_modules, and a project path with spaces
- [ ] #5 README describes the warning
<!-- AC:END -->
