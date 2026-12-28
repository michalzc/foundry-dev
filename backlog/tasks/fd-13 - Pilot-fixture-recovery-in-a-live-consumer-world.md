---
id: FD-13
title: Pilot fixture recovery in a live consumer world
status: Done
assignee:
  - '@claude'
created_date: '2026-12-28T20:04:43Z'
updated_date: '2026-12-28T20:42:05Z'
field_updated_at:
  status: '2026-12-28T20:38:58.348Z'
  assignee: '2026-12-28T20:35:17.440Z'
  content: '2026-12-28T20:42:05.379Z'
labels:
  - ready-for-human
milestone: m-0
dependencies:
  - FD-8
documentation:
  - docs/live-verification.md
modified_files:
  - docs/live-verification.md
  - docs/foundry-14-notes.md
ordinal: 13000
workflow_history:
  - at: '2026-12-28T20:04:45Z'
    status: To Do
  - at: '2026-12-28T20:35:17Z'
    from: To Do
    status: In Progress
  - at: '2026-12-28T20:38:58Z'
    author: '@claude'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The example in `docs/examples/fixture-recovery/` (FD-8) was only tested against a fake world, which shares its author's assumptions about Foundry. A review already found one such assumption to be wrong: a document missing from the tab's collection was taken for deleted. Consumers should not copy the example before it has run in a real Foundry. Use a development world of a consuming project, and coordinate with its owner: the suites write to the world.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 In a live Foundry 14 development world of one consumer, the sample suite passes and leaves no documents and no record
- [x] #2 After a reload between two creations, the recovery suite removes exactly the recorded documents, and its second run passes
- [x] #3 After a prevented deletion the document stays recorded, and a retry removes it
- [x] #4 Differences from the documented behaviour are corrected in the example, its tests and docs/live-verification.md
<!-- AC:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Piloted the example in the flexible-d6-dev world of Flexible D6 (Foundry 14.371, headless Chromium, 2026-12-28). Only WORLD and SYSTEM were changed in the copy; the suites were configured outside the consumer repository, so nothing changed there.

- Sample suite: passed; no documents and no record left.
- Reload between two creations: the sample suite refused to run, the recovery removed only the recorded actor, and its second run passed.
- Reload right after sending the third of three creations: the server made the document, the tab never got the acknowledgement, and the recovery removed all three, last one first.
- Deletion prevented by a hook: the journal stayed recorded and the actor was removed. A retry with the hook still there failed; after a reload it removed the journal.
- Also as documented: a creation prevented by a hook, a document taken out of the collection of the tab by hand, a scene deleted with its token, another with its combat, and a timed-out suite.

After each recovery the ids of the world documents, settings excluded, were the same as before the pilot. No difference from the documented behaviour was found, so the example and its tests are unchanged. The guide and the Foundry notes record what was checked. Not checked live: a fixture that no longer validates after the reload, and stopping the browser before recovering.
<!-- SECTION:FINAL_SUMMARY:END -->
