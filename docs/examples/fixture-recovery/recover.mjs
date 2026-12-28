// Example suite that removes what an interrupted run left behind; see fixtures.mjs.
// The runner reports the removed documents as "missing" and fails this run, because the
// world did change. Compare those lines with the note, then run it again: with nothing
// left to recover it passes.
import { removeFixtures } from './fixtures.mjs';

export default async ({ check, note }) => {
  // Noted first, so that a recovery that fails halfway still reports what it removed.
  const removed = [];
  note('removed', removed);
  await removeFixtures(({ type, id }) => removed.push(`${type}: ${id}`));
  // A failure throws above; the runner requires at least one check.
  check('no recorded fixture is left', true);
};
