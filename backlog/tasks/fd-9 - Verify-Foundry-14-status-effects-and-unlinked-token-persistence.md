---
id: FD-9
title: Verify Foundry 14 status effects and unlinked token persistence
status: Done
assignee:
  - '@claude'
created_date: '2026-12-27T00:13:25Z'
updated_date: '2026-12-28T15:36:26Z'
field_updated_at:
  status: '2026-12-28T15:36:26.828Z'
  assignee: '2026-12-28T15:25:29.408Z'
  content: '2026-12-28T15:36:26.828Z'
labels:
  - ready-for-agent
milestone: m-0
dependencies: []
modified_files:
  - docs/foundry-14-notes.md
ordinal: 9000
workflow_history:
  - at: '2026-12-27T00:13:26Z'
    status: To Do
  - at: '2026-12-28T15:25:29Z'
    from: To Do
    status: In Progress
  - at: '2026-12-28T15:36:26Z'
    author: '@claude'
    from: In Progress
    status: Done
    checked: {ac: [1, 2]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
## What to build

Check OpenQuest observations against 14.371 before sharing them with consumers.

Workspace .::doc-1 (December 2026 tooling review)
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Record results for single and batch embedded creates on fresh and initialized unlinked tokens before and after reload, with disposable fixtures removed.
- [x] #2 Document verified status registration, fixed IDs and expiry behavior with source evidence and distinguish any unreproduced observation.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect Foundry 14.371 sources for the OpenQuest status-effect observations (registration, fixed IDs, expiry, special statuses, defeated toggle).
2. Reproduce the unlinked-token single and batch embedded create behavior live in an oq-dev 14.371 session before and after reload, using disposable fixtures and deleting them afterwards.
3. Update docs/foundry-14-notes.md with the verified unlinked-token and status-effect behavior, source evidence and unreproduced observations.
4. Run the relevant checks, review with reviewer-ds, commit and finish FD-9.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Added Unlinked tokens and Status effects to docs/foundry-14-notes.md with 14.371 source citations, live unlinked-token results and the unreproduced Apply effect dialog note; status behaviour marked as source-checked only. node --test tools/*.test.mjs: 117 passing.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @claude
created: 2026-12-28T15:36:13Z

---

Verified in the 14.371 sources and recorded in docs/foundry-14-notes.md:
- Status registration: CONFIG.statusEffects is the config.mjs Proxy (id keys kept in step by length/index assignment); the client.mjs statusEffects setter is marked deprecated since v14.
- Fixed IDs: Actor#toggleStatusEffect, token HUD highlighting and ActiveEffect.fromStatusEffect use a fixed _id (toggle and HUD only that effect; implicit statuses require _id; synthetic actors merge delta effects through ActorDelta#applyDelta); without _id toggle deletes every single-status effect.
- Expiry: isSuppressed falls back to duration.expired unless system data defines isSuppressed; active excludes it. The active GM records duration.expired under the default expiryAction "update"; registry refresh handles it and reload only prepares durations.
- Also checked: fromStatusEffect localizes name only; HUD order then label; deleting BLIND/INVISIBLE special-status keys leaves vision/detection asking hasStatusEffect(undefined); tracker defeated toggle calls toggleStatusEffect with overlay and active, and another Dead effect keeps Combatant#isDefeated true.
These status-effect entries are source-verified here, not re-exercised live in this pass; OQ-58 and OQ-59 record earlier live checks.

---

author: @claude
created: 2026-12-28T15:36:13Z

---

Live verification 2026-12-28: Foundry 14.371, world oq-dev, system oq, headless Chromium GM via `nix run .#start-dev -- --headless --join`.
Fixtures: disposable Scene "FD9 unlinked verification" and unlinked Actor "FD9 unlinked actor" with 8 unlinked tokens (4 fresh named like the actor, stored delta null; 4 initialized with own names, stored delta at creation). All removed afterwards: Scene and Actor deleted, raw server Actor/Scene/Token queries found no FD9 entries and no tokens for the deleted actor, and the localStorage fixture key was cleared.
Results before and after two reloads:
- Fresh single ActiveEffect: returned and shown, server delta stored with the effect, present after reload.
- Fresh batch 2 ActiveEffects: server logged "Created 2 ActiveEffect documents" and client showed both, raw server delta stayed null, both absent after reload.
- Fresh single Item: server delta stored with the item, present after reload.
- Fresh batch 2 Items: returned and shown, raw server delta stayed null, both absent after reload.
- Initialized (delta stored at creation) single and batch ActiveEffects and Items: all stored in delta and present after reload.
- Initialized after a first single write: batch 2 ActiveEffects and batch 2 Items stored in delta and present after reload.
Not reproduced separately: the Apply effect dialog path reported by OQ-59 (the matrix used direct createEmbeddedDocuments calls).

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Documented the verified Foundry 14.371 unlinked-token persistence and status-effect behaviour in docs/foundry-14-notes.md. Live check in oq-dev (14.371, headless GM Chromium, 2026-12-28) reproduced that fresh unlinked tokens lose batch ActiveEffect/Item creates before reload while single creates store the delta and later batches persist; initialized tokens keep both. All disposable fixtures were removed and verified with raw server queries. Status registration, fixed IDs, expiry, special-status removal and the defeated toggle were checked against the 14.371 sources and marked as source-checked, with the Apply effect dialog path noted as not separately reproduced. Node tests: 117 passing. OQ-113 can now link to the shared notes.
<!-- SECTION:FINAL_SUMMARY:END -->
