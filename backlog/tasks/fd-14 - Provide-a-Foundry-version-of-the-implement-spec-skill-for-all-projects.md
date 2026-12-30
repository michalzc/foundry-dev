---
id: FD-14
title: Provide a Foundry version of the implement-spec skill for all projects
status: To Do
assignee: []
created_date: '2026-12-29T14:45:39Z'
labels:
  - needs-triage
dependencies: []
type: feature
ordinal: 14000
workflow_history:
  - at: '2026-12-29T14:45:41Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Foundry projects implement specs with `/implement-spec`, a third-party skill installed in `~/.agents/skills`. Local edits to it would conflict with upstream updates, and it knows nothing about Foundry. A version of our own, probably kept here so that every Foundry project can use it, can include what a Foundry change needs.

What was missing when it ran on OQ-41 and OQ-42 in `oq-system` (2026-12-29):

- **No in-world QA.** The skill goes from merge to code review to done. The tickets had manual criteria, so the orchestrator started a QA agent on its own initiative. That agent found the only serious defect (item effects of unlinked tokens reverting after a page reload, with lost HP). 865 unit tests, two code reviews and the browser suites had passed.
- **No rule for the one live world.** Implementers work in Git worktrees, but only the main checkout holds the Foundry data, and one `start-dev` session serves one build. QA and the check of the fixes therefore have to run after the merge, one at a time, in the main checkout.
- **Merge agents for clean merges.** Two agents used about 37,000 tokens each on conflict-free merges and repeated checks the implementers had just run.

Existing pieces to build on: `docs/` here is linked into consuming projects, and `oq-system` has a project skill for driving its world (`.agents/skills/dev-world-qa/SKILL.md`). Commands, ticket conventions and the QA recipe differ per project, so the shared skill has to get them from the project.

Open question: how consuming projects receive the skill (for example a link made by the development shell, like the shared docs, or an installation in the user's skills directory).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A skill of our own takes a spec or a set of tickets to a reviewed integration branch, and is maintained independently of the third-party `implement-spec`
- [ ] #2 After the merges it runs the manual acceptance criteria of the tickets in the live development world, and does not mark a ticket Done while one has failed or was not run
- [ ] #3 Code review and QA findings go to one fixing agent, and the affected scenarios are run again in the world on the final code
- [ ] #4 Only the main checkout runs the world, one session at a time; a session the run started is stopped at the end, and one it did not start is left running
- [ ] #5 The orchestrator does conflict-free merges itself and starts a merge agent only for conflicts
- [ ] #6 The skill holds no project-specific commands or ticket conventions; a project without the guidance it needs gets a message naming what is missing
- [ ] #7 README.md documents how a consuming project gets the skill and what it must provide
- [ ] #8 A pilot implements at least one real ticket with a manual criterion in a consuming project, and its result is recorded here
<!-- AC:END -->
