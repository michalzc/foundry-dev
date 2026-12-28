// Example of browser fixtures that can be removed after an interrupted suite.
//
// Copy this directory to your suites, for example as tests/foundry/fixture-recovery/,
// and set WORLD and SYSTEM. smoke.mjs shows a suite that uses it, recover.mjs the suite
// that cleans up after a reload.
//
// The ids are kept in the tab's localStorage, which survives a reload and a restart of
// the browser: `defer` tasks don't. It belongs to the browser profile and Foundry's
// address, so recover in the same profile and on the same port.

// The only world and system these fixtures are created in and removed from. Write them
// here: a session can be started in another world with FOUNDRY_WORLD.
const WORLD = 'example-dev';
const SYSTEM = 'example';
const KEY = `foundry-fixtures:${WORLD}:${SYSTEM}`;

// Called before every write, since the tab may have changed during the previous one.
function assertSession() {
  if (!game.ready || !game.user.isGM || game.world.id !== WORLD || game.system.id !== SYSTEM) {
    throw new Error(`Fixtures need a ready GM session in the world ${WORLD} with the system ${SYSTEM}.`);
  }
}

// The recorded documents, oldest first: [{ type: 'Actor', id: '…' }].
function readRecord() {
  const stored = localStorage.getItem(KEY);
  if (stored === null) return [];
  let record;
  try { record = JSON.parse(stored); } catch { /* Refused below. */ }
  const valid = record?.version === 1 && record.world === WORLD && record.system === SYSTEM
    && Array.isArray(record.documents)
    && record.documents.every(entry => typeof entry?.id === 'string' && entry.id && game.collections.get(entry.type));
  if (!valid) throw new Error(`localStorage['${KEY}'] is not a valid fixture record. Nothing was changed: inspect it.`);
  return record.documents;
}

function writeRecord(documents) {
  if (!documents.length) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify({ version: 1, world: WORLD, system: SYSTEM, documents }));
}

// Call first in a suite, before `defer(removeFixtures)`: it refuses to continue while
// an interrupted run still has a record.
export function startFixtures() {
  assertSession();
  if (localStorage.getItem(KEY) !== null) {
    throw new Error('An interrupted run left fixtures behind. Run the recovery suite first.');
  }
}

// Creates a world document, such as an Actor or a Scene. What is embedded in it needs no
// record of its own, as it is deleted with it. Don't embed anything in other documents.
export async function createFixture(documentClass, data) {
  assertSession();
  const type = documentClass.documentName;
  if (!game.collections.get(type)) throw new Error(`${type} is not a world document.`);
  // Choosing the id and recording it before the write leaves no moment at which a reload
  // could lose it. An id that was recorded but never created does no harm.
  const id = foundry.utils.randomID();
  writeRecord([...readRecord(), { type, id }]);
  const document = await documentClass.create({ ...data, _id: id }, { keepId: true, renderSheet: false });
  if (!document) throw new Error(`Foundry did not create the ${type} ${data.name}.`);
  return document;
}

// Removes the recorded documents, last one first, and nothing else. Each leaves the
// record only once it is gone, so after a failure run it again. Returns what it removed.
export async function removeFixtures() {
  assertSession();
  const removed = [];
  const failures = [];
  for (const { type, id } of readRecord().reverse()) {
    const collection = game.collections.get(type);
    // A document that failed validation at load exists, but is not in the collection.
    const exists = () => collection.has(id) || collection.invalidDocumentIds.has(id);
    if (exists()) {
      let reason = 'it is still there after the deletion';
      assertSession();
      try { await collection.documentClass.deleteDocuments([id]); }
      catch (error) { reason = error.message; }
      assertSession();
      if (exists()) {
        failures.push(`${type} ${id}: ${reason}`);
        continue;
      }
      removed.push({ type, id });
    }
    writeRecord(readRecord().filter(entry => entry.type !== type || entry.id !== id));
  }
  if (failures.length) throw new Error(`Fixtures not removed, and still recorded: ${failures.join('; ')}`);
  return removed;
}
