---
id: FD-13
title: Pilot fixture recovery in a live consumer world
status: To Do
assignee: []
created_date: '2026-12-28T20:04:43Z'
labels:
  - ready-for-human
milestone: m-0
dependencies:
  - FD-8
documentation:
  - docs/live-verification.md
ordinal: 13000
workflow_history:
  - at: '2026-12-28T20:04:45Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The example in `docs/examples/fixture-recovery/` (FD-8) was only tested against a fake world, which shares its author's assumptions about Foundry. A review already found one such assumption to be wrong: a document missing from the tab's collection was taken for deleted. Consumers should not copy the example before it has run in a real Foundry. Use a development world of a consuming project, and coordinate with its owner: the suites write to the world.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 In a live Foundry 14 development world of one consumer, the sample suite passes and leaves no documents and no record
- [ ] #2 After a reload between two creations, the recovery suite removes exactly the recorded documents, and its second run passes
- [ ] #3 After a prevented deletion the document stays recorded, and a retry removes it
- [ ] #4 Differences from the documented behaviour are corrected in the example, its tests and docs/live-verification.md
<!-- AC:END -->
