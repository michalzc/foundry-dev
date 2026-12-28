// Example suite with fixtures that survive an interruption; see fixtures.mjs.
import { createFixture, removeFixtures, startFixtures } from './fixtures.mjs';

export default async ({ check, defer }) => {
  startFixtures();
  // Before the first creation, so that a partial one is cleaned up too.
  defer(() => removeFixtures());
  // Use an actor type of your system.
  const actor = await createFixture(Actor, { name: 'QA actor', type: 'character' });
  const journal = await createFixture(JournalEntry, { name: 'QA journal' });
  check('the actor is in the world', game.collections.get('Actor').has(actor.id));
  check('the journal entry is in the world', game.collections.get('JournalEntry').has(journal.id));
};
