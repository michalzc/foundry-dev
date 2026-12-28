---
id: FD-11
title: Report Foundry startup browser errors separately from suite failures
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T17:49:52Z'
updated_date: '2026-12-28T11:55:38Z'
field_updated_at:
  status: '2026-12-28T11:46:28.344Z'
  assignee: '2026-12-28T11:35:19.644Z'
  labels: '2026-12-28T01:45:56.576Z'
  content: '2026-12-28T11:55:38.396Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
references:
  - tools/start-dev.mjs
  - tools/foundry-test.mjs
  - tools/foundry-test-page.mjs
modified_files:
  - tools/start-dev.mjs
  - tools/start-dev.test.mjs
  - tools/foundry-test.mjs
  - tools/foundry-test.test.mjs
  - README.md
  - docs/live-verification.md
priority: high
type: enhancement
ordinal: 11000
workflow_history:
  - at: '2026-12-27T17:49:53Z'
    status: To Do
  - at: '2026-12-28T11:35:19Z'
    from: To Do
    status: In Progress
  - at: '2026-12-28T11:46:28Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4, 5, 6, 7, 8]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
During MYTH-101 verification on 2026-12-27, headless Foundry 14.371 logged a ReleaseData validation error in Setup and three ChatMessage initialization failures before `World ready:` in mythras-ng-test. The later Mythras smoke and interaction suites passed (10 and 185 checks), and the Centaur import itself produced no errors. A reviewer discovered the startup failures only by reading the launcher log afterwards.

`start-dev` already prints browser errors to stderr with a `[browser]` prefix. A caller running verification after startup needs to see these diagnostics without parsing a separate terminal log. FD-3 covers failures during a suite. This task covers the gap before readiness. Repairing individual worlds or their chat records is outside scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Once the session is ready, its state file, and so `start-dev status`, has the console errors, uncaught exceptions and unhandled rejections of the capture window, from the start of the browser to `World ready:`.
- [x] #2 `start-dev test` reports startup errors apart from suite results, in text and JSON, even when all suites pass, and once per run regardless of the number of suites.
- [x] #3 The report distinguishes a clean startup, one with errors, an incomplete capture (no automatic join, or the connection to the tab was lost) and an unknown one (no record in the state file).
- [x] #4 Original messages are preserved up to 2000 characters, and a message that was cut is marked. An error logged just before `game.ready` is included, and a replayed message is not recorded twice.
- [x] #5 Startup errors change neither the exit code nor any suite result, and `allowedErrors` does not hide them. Errors during a suite keep their existing attribution.
- [x] #6 A new session and a successful `restart-world` replace the record. `reload` and a refused restart leave it unchanged.
- [x] #7 Automated tests cover clean startup, startup errors followed by passing suites, a distinct failure during a suite, an incomplete capture, a missing record and `restart-world`, without a licensed Foundry installation.
- [x] #8 README.md explains the capture window, the state file field, how to read the report, and that startup errors do not affect the exit status or `allowedErrors`. The live verification guide points to the report.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add startup error capture to followBrowser (2000-char formatting, replay dedup, connection-loss completeness) and publish `startup` in the state file when ready.
2. Reset/capture startup around `restart-world`, preserving the previous record on refused restarts and ignoring `reload`.
3. Report `startup` in `start-dev test` text and JSON without changing exit codes, suites, or `allowedErrors`.
4. Add unit and session tests for clean/errors/incomplete/unknown/restart-world/reload and suite separation.
5. Document the capture window, state field and report in README.md and docs/live-verification.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented startup capture in `followBrowser`/`startupRecorder`, published `startup` in the state file on readiness (including a flush barrier for late errors), reset it around `restart-world`, and reported it in `start-dev test` text and JSON. Added unit and mocked session tests for clean/error/incomplete/unknown, reload, restart, refused restart, late errors and replay deduplication; updated README and live verification docs.

Review fixes: made the readiness barrier wait for the tab's reply instead of succeeding after a short timeout (regression test with a delayed startup error); kept capture open through watcher and control setup; marked restart windows incomplete and ignored replayed history until the new connection round trip when a restart begins disconnected; replaced timestamp-only replay filtering with per-connection replay counts so repeated occurrences at the same timestamp are kept; made startup messages fit 2000 characters total and stopped counting omission notes as errors.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-28T01:45:56Z

---

> *This was generated by AI during triage.*

## Agent Brief

**Category:** enhancement
**Summary:** Record the Foundry tab's startup errors with the session, and show them in `start-dev status` and `start-dev test` apart from suite results

**Current behavior:**
A running session follows the Foundry tab and prints its errors to stderr as `[browser]` lines, but does not keep them. `start-dev test` is a separate process that knows the session only through its state file, and listens for errors only while a suite runs. Errors logged before `World ready:` are therefore invisible to it, and to projects with their own runner.

The run that prompted this task used such a runner (`yarn foundry:test` in mythras-ng), so a change to the `start-dev test` report alone would not have covered it.

**Desired behavior:**
The session records the errors of its startup and publishes them in the state file once it is ready. `start-dev status` prints them as part of that file. `start-dev test` reports them once, apart from the suites, in text and JSON.

Decided with the maintainer:

- **Capture window.** From the start of the browser until `World ready:`, including Setup, joining and any reload for module activation. `restart-world` starts a new window, which ends when the world is ready again, and its record replaces the old one. If a restart is refused and the session carries on as before, the previous record stays. `reload` does not touch the record: its errors appear only in the log, as now.
- **Exit code.** Startup errors never change the exit code of `start-dev test` or `start-dev status`.
- **`allowedErrors`** does not apply to startup errors. Even `[ "." ]` does not hide them.
- **No automatic join.** `World ready:` is then printed at the join screen, before the world loads in the tab. Such a record is incomplete, even if it has no errors.

Edge cases:

- Errors reach the session on another connection than the readiness check. One logged just before `game.ready` must still be in the record.
- The connection that follows the tab can close and reopen, and may miss errors in between. If that happens during the window, the record is incomplete, not clean.
- A connection replays the page's earlier messages when it opens. An error must not be recorded twice because of that. The same message logged several times is several errors.
- A state file without a record, e.g. from a session started by an older version, is unknown, not clean.
- If `start-dev test` stops before it reads a ready session (wrong arguments, no session, not ready), it has no startup information to report and must not claim a clean startup. Its error and exit code stay as they are.

**Key interfaces:**

- Session state file: a new `startup` field, `null` until the session is ready and while a restart is in progress. Otherwise `{ "complete": boolean, "errors": string[] }`, with the errors in order.
- `start-dev test --json`: a new top-level `startup`, `{ "status": "clean" | "errors" | "incomplete" | "unknown", "errors": string[] }`, or `null` if no ready session was read. An incomplete record keeps the status `incomplete` and lists the errors it has. `suites` and `error` keep their shape.
- `start-dev test` text output: one startup block per run, whatever the number of suites, that states the status and lists the errors. With `--json`, stdout stays a single JSON object.
- Error text: the original message without the `[browser]` prefix or the log's 12-line limit. Limit it to 2000 characters, as for suite errors, and mark a message that was cut. If the number of errors is limited too, say how many were left out.
- The `[browser]` log lines stay as they are.

**Acceptance criteria:** those of this task, updated together with this brief.

**Out of scope:**

- Repairing worlds or their chat records.
- Errors between `World ready:` and a suite, or after `reload`. They stay in the log.
- A setting or option that makes startup errors fail a run.
- Changes in consuming projects. mythras-ng's own runner would have to read `startup` from the state file, and flexible-d6's wrapper copies only `suites` and `error` from the JSON.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Record Foundry tab startup errors (from browser start through World ready:, including restart windows) in the state file's `startup` field, exposed by `start-dev status` and reported once apart from suites by `start-dev test` in text and JSON. Captures mark truncation and error-count omissions, detect incomplete windows (no autoJoin, lost/unavailable follow connection), preserve replay deduplication and ordering while keeping repeated occurrences, leave exit codes/suites/allowedErrors untouched, and keep reload/refused-restart records unchanged. Documented the behavior and verified with `node --test tools/*.test.mjs` (117 tests passing).
<!-- SECTION:FINAL_SUMMARY:END -->
