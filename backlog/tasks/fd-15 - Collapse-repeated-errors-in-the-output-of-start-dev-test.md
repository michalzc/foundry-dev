---
id: FD-15
title: Collapse repeated errors in the output of start-dev test
status: To Do
assignee: []
created_date: '2026-12-30T19:48:41Z'
updated_date: '2026-12-30T19:48:48Z'
field_updated_at:
  labels: '2026-12-30T19:48:48.867Z'
  content: '2026-12-30T19:48:48.867Z'
labels:
  - ready-for-agent
dependencies: []
type: enhancement
ordinal: 15000
workflow_history:
  - at: '2026-12-30T19:48:42Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A suite that causes the same uncaught error many times prints its full stack trace every time. An OpenQuest suite whose canvas was torn down while core animations still ran printed two distinct errors dozens of times, which buried its 63 check results and its notes (OQ-63, 2026-12-30).

`printSuite` in `tools/foundry-test.mjs` should print each distinct error of a suite once, with how often it occurred. Errors are the same when their text and their context (section and application) are the same. The same goes for the cleanup errors.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The plain output prints an error that repeats with the same text and context once, with its count; an error that occurs once looks as it does now.
- [ ] #2 Errors that differ in text, section or application context stay separate, in order of first occurrence.
- [ ] #3 Repeated errors still fail the suite, and --json still reports every error with its context.
- [ ] #4 Runtime tests cover a repeated error, equal texts in different sections, and --json.
<!-- AC:END -->
