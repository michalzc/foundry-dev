import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runSuite } from './foundry-test-page.mjs';

const EXAMPLE = process.env.FIXTURE_RECOVERY_EXAMPLE
  ?? fileURLToPath(new URL('../docs/examples/fixture-recovery', import.meta.url));
const load = file => import(pathToFileURL(join(EXAMPLE, file)));
const { createFixture, removeFixtures, startFixtures } = await load('fixtures.mjs');
const { default: smoke } = await load('smoke.mjs');
const { default: recover } = await load('recover.mjs');

const options = { world: 'example-dev', system: 'example', generation: 14, module: null, settings: [] };
const KEY = 'foundry-fixtures:example-dev:example';
const TYPES = ['Actor', 'JournalEntry'];

// A world whose documents and localStorage outlive the tab. As in Foundry 14.371, the
// server keeps the given _id with `keepId` and refuses one in use, create() returns
// undefined if a hook prevents it, and a document that fails validation at load is only
// in the collection's `invalidDocumentIds`.
function fakeWorld(t) {
  const database = new Map(TYPES.map(type => [type, new Map([['mine', { _id: 'mine', name: 'Mine' }]])]));
  const stored = new Map();
  const world = {
    database, stored, writes: [], invalid: new Set(), beforeCreate() {}, afterCreate() {}, beforeDelete() {},
    record: () => stored.has(KEY) ? JSON.parse(stored.get(KEY)).documents : null,
    ids: type => [...database.get(type).keys()],
    // What a reload does: a new page, whose collections come from the database.
    reload(session = {}) {
      const collections = new Map();
      const classes = {};
      let nextId = 0;
      for (const type of TYPES) {
        const collection = Object.assign(new Map(), { documentName: type, invalidDocumentIds: new Set() });
        const rows = database.get(type);
        for (const [id, data] of rows) {
          if (world.invalid.has(id)) collection.invalidDocumentIds.add(id);
          else collection.set(id, { id, ...data });
        }
        collection.documentClass = classes[type] = class {
          static documentName = type;
          static async create(data, { keepId = false } = {}) {
            if (await world.beforeCreate(type, data) === false) return undefined;
            const id = keepId && data._id ? data._id : `server${world.writes.length}`;
            if (rows.has(id)) throw new Error(`The _id [${id}] already exists`);
            world.writes.push(`create ${type}`);
            rows.set(id, { ...data, _id: id });
            await world.afterCreate(type, id);
            const document = { id, ...data };
            collection.set(id, document);
            return document;
          }
          static async deleteDocuments(ids) {
            for (const id of ids) {
              if (await world.beforeDelete(type, id) === false) continue;
              world.writes.push(`delete ${type}`);
              rows.delete(id);
              collection.delete(id);
              collection.invalidDocumentIds.delete(id);
            }
          }
        };
        collections.set(type, collection);
      }
      const game = {
        ready: true, world: { id: 'example-dev' }, system: { id: 'example' }, release: { generation: 14 },
        user: { isGM: true }, scenes: [], collections: Object.assign(collections, {
          [Symbol.iterator]: () => collections.values(),
        }), ...session,
      };
      const prefix = Math.random().toString(36).slice(2, 8);
      const foundry = {
        applications: { instances: new Map() },
        utils: { randomID: () => `${prefix}${String(nextId++).padStart(10, '0')}` },
      };
      const localStorage = {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => { stored.set(key, String(value)); },
        removeItem: key => { stored.delete(key); },
      };
      for (const [name, value] of Object.entries({ game, foundry, localStorage, ...classes })) {
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
      }
      world.page = {
        game, foundry, console: { error() {} }, setTimeout, addEventListener() {}, removeEventListener() {},
        navigator: { locks: { request: (_name, _options, run) => run({}) } },
      };
    },
    run: suite => runSuite(options, world.page, () => suite),
  };
  t.after(() => { for (const name of ['game', 'foundry', 'localStorage', ...TYPES]) delete globalThis[name]; });
  world.reload();
  return world;
}

test('a suite that finishes leaves neither fixtures nor a record', async t => {
  const world = fakeWorld(t);
  const result = await world.run(smoke);
  assert.deepEqual([result.errors, result.cleanup], [[], []]);
  assert.ok(result.checks.length && result.checks.every(({ ok }) => ok));
  assert.deepEqual(world.writes, ['create Actor', 'create JournalEntry', 'delete JournalEntry', 'delete Actor']);
  assert.equal(world.record(), null);
});

test('a partial creation is removed by the suite itself', async t => {
  const world = fakeWorld(t);
  world.beforeCreate = type => type !== 'JournalEntry';
  const result = await world.run(smoke);
  assert.match(result.errors.join(), /did not create the JournalEntry/);
  assert.deepEqual(result.cleanup, []);
  assert.deepEqual([world.ids('Actor'), world.ids('JournalEntry')], [['mine'], ['mine']]);
  assert.equal(world.record(), null);
});

// Runs the suite until the tab reloads during the creation of its second document.
async function interrupted(world, { written }) {
  await new Promise(accept => {
    const gone = new Promise(() => {});
    const reload = type => {
      if (type !== 'JournalEntry') return true;
      accept();
      return gone;
    };
    if (written) world.afterCreate = reload;
    else world.beforeCreate = reload;
    world.run(smoke);
  });
  Object.assign(world, { beforeCreate() {}, afterCreate() {} });
  world.reload();
}

for (const written of [false, true]) {
  test(`a reload ${written ? 'after' : 'before'} the second write leaves a record that recovers everything`, async t => {
    const world = fakeWorld(t);
    await interrupted(world, { written });
    const fixtures = TYPES.flatMap(type => world.ids(type).filter(id => id !== 'mine').map(id => `${type}: ${id}`));
    assert.equal(fixtures.length, written ? 2 : 1);

    const refused = await world.run(smoke);
    assert.match(refused.errors.join(), /Run the recovery suite first/);
    assert.deepEqual(refused.cleanup, []);
    assert.equal(world.record().length, 2);

    const first = await world.run(recover);
    assert.deepEqual(first.errors, []);
    assert.deepEqual([...first.notes.removed].sort(), fixtures);
    assert.deepEqual(first.cleanup, fixtures.map(line => `missing ${line}`));
    assert.deepEqual([world.ids('Actor'), world.ids('JournalEntry')], [['mine'], ['mine']]);
    assert.equal(world.record(), null);

    const second = await world.run(recover);
    assert.deepEqual([second.errors, second.cleanup, second.notes.removed], [[], [], []]);
    assert.deepEqual((await world.run(smoke)).cleanup, []);
  });
}

for (const [name, beforeDelete, reason] of [
  ['refused', type => type !== 'Actor', /Actor \S+: it is still there/],
  ['failing', type => { if (type === 'Actor') throw new Error('no connection'); }, /Actor \S+: no connection/],
]) {
  test(`a ${name} deletion keeps only that document recorded until a retry removes it`, async t => {
    const world = fakeWorld(t);
    await interrupted(world, { written: true });
    const [actor] = world.record();
    world.beforeDelete = beforeDelete;
    assert.match((await world.run(recover)).errors.join(), reason);
    assert.deepEqual(world.record(), [actor]);
    assert.deepEqual(world.ids('JournalEntry'), ['mine']);

    world.beforeDelete = () => {};
    world.reload();
    assert.deepEqual((await world.run(recover)).notes.removed, [`Actor: ${actor.id}`]);
    assert.equal(world.record(), null);
  });
}

test('a fixture that no longer validates after the reload is removed too', async t => {
  const world = fakeWorld(t);
  await interrupted(world, { written: true });
  world.invalid.add(world.record()[0].id);
  world.reload();
  assert.equal((await world.run(recover)).notes.removed.length, 2);
  assert.deepEqual(world.ids('Actor'), ['mine']);
});

test('another world, another system or a player changes neither documents nor the record', async t => {
  const world = fakeWorld(t);
  await interrupted(world, { written: true });
  const { writes, stored } = structuredClone({ writes: world.writes, stored: world.stored });
  for (const session of [
    { world: { id: 'campaign' } }, { system: { id: 'dnd5e' } }, { user: { isGM: false } }, { ready: false },
  ]) {
    world.reload(session);
    assert.throws(startFixtures, /need a ready GM session/);
    await assert.rejects(createFixture(globalThis.Actor, { name: 'QA' }), /need a ready GM session/);
    await assert.rejects(removeFixtures(), /need a ready GM session/);
    assert.deepEqual([world.writes, world.stored], [writes, stored]);
  }
});

test('a session that changes during the recovery stops it with the record kept', async t => {
  const world = fakeWorld(t);
  await interrupted(world, { written: true });
  const record = world.record();
  world.beforeDelete = () => { globalThis.game.user.isGM = false; };
  await assert.rejects(removeFixtures(), /need a ready GM session/);
  assert.deepEqual(world.record(), record);
  assert.equal(world.ids('Actor').length, 2);
});

test('an invalid record is left alone, with every document', async t => {
  const world = fakeWorld(t);
  const valid = { version: 1, world: 'example-dev', system: 'example', documents: [{ type: 'Actor', id: 'mine' }] };
  for (const text of ['{', 'null', ...[
    { version: 2 }, { world: 'campaign' }, { system: 'dnd5e' }, { documents: {} },
    { documents: [...valid.documents, { type: 'Token', id: 'a' }] }, { documents: [...valid.documents, { type: 'Actor' }] },
  ].map(change => JSON.stringify({ ...valid, ...change }))]) {
    world.stored.set(KEY, text);
    await assert.rejects(removeFixtures(), /not a valid fixture record/);
    assert.equal(world.stored.get(KEY), text);
  }
  assert.deepEqual(world.writes, []);
});

test('only world documents can be fixtures', async t => {
  const world = fakeWorld(t);
  await assert.rejects(createFixture({ documentName: 'Token' }, {}), /not a world document/);
  assert.equal(world.record(), null);
});
