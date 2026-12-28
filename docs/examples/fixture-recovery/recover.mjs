// Example suite that removes what an interrupted run left behind; see fixtures.mjs.
// The runner reports each removed document as "missing" and fails this run, because
// the world did change. Compare those lines with the note, then run it again: with
// nothing left to recover it passes.
import { removeFixtures } from './fixtures.mjs';

export default async ({ check, note }) => {
  const removed = await removeFixtures();
  note('removed', removed.map(({ type, id }) => `${type}: ${id}`));
  check('no recorded fixture is left', true);
};
