import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { runSuite } from './foundry-test-page.mjs';
import { bundleSuite, testArguments, testSession } from './foundry-test.mjs';
import { executable } from './start-dev.mjs';

const esbuild = await executable(['esbuild']).catch(error => {
  if (process.env.REQUIRE_ESBUILD) throw error;
});
const options = { world: 'example-dev', system: 'example', generation: 14, module: null, settings: ['core.dice'] };

// The parts of Foundry's window the runner uses.
function fakePage(overrides = {}) {
  const collection = (documentName, ids) => Object.assign(new Map(ids.map(id => [id, { id }])), { documentName });
  const scenes = Object.assign([{ id: 'scene', tokens: new Map([['token', {}]]) }], {});
  const actors = collection('Actor', ['hero']);
  const values = { 'core.dice': { d20: '' } };
  const listeners = new Map();
  let locked = false;
  const page = {
    game: {
      ready: true, world: { id: 'example-dev' }, system: { id: 'example' }, release: { generation: 14 }, user: { isGM: true },
      modules: new Map(), actors, scenes, collections: [actors, collection('ChatMessage', [])],
      settings: { get: (scope, key) => values[`${scope}.${key}`] },
      ...overrides,
    },
    foundry: { applications: { instances: new Map([['sidebar', {}]]) } },
    console: { error() {} },
    setTimeout,
    navigator: { locks: { async request(_name, _options, run) {
      if (locked) return run(null);
      locked = true;
      try { return await run({}); } finally { locked = false; }
    } } },
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: name => listeners.delete(name),
  };
  return { page, actors, values, listeners };
}

test('a wrong session is refused before the suite is loaded', async () => {
  for (const [change, reason] of [
    [{ ready: false }, /not ready/], [{ world: { id: 'mine' } }, /world is mine/], [{ system: { id: 'dnd5e' } }, /system is dnd5e/],
    [{ release: { generation: 13 } }, /generation is 13/], [{ user: { isGM: false } }, /not a GM/],
  ]) {
    const { page } = fakePage(change);
    const result = await runSuite(options, page, () => assert.fail('loaded'));
    assert.match(result.refused, reason);
  }
  const { page } = fakePage();
  assert.match((await runSuite({ ...options, module: 'addon' }, page, () => assert.fail('loaded'))).refused, /module addon is not active/);
  page.game.modules.set('addon', { active: true });
  assert.equal((await runSuite({ ...options, module: 'addon' }, page, () => () => {})).refused, undefined);
});

test('teardown runs in reverse order after a failure, and a clean suite leaves nothing to report', async () => {
  const { page, actors, listeners } = fakePage();
  const originalError = page.console.error;
  const order = [];
  const result = await runSuite(options, page, () => async ({ defer, check, note, skip }) => {
    actors.set('fixture', {});
    defer(() => { order.push('actor'); actors.delete('fixture'); });
    defer(() => { order.push('item'); });
    check('works', true);
    check('compares', false, { got: 1 });
    note('size', 3);
    skip('contested', 'no scene');
    throw new Error('broke');
  });
  assert.deepEqual(order, ['item', 'actor']);
  assert.deepEqual(result.checks, [{ name: 'works', ok: true }, { name: 'compares', ok: false, detail: '{"got":1}' }]);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /broke/);
  assert.deepEqual([result.cleanup, result.confirmed, result.notes, result.skipped], [[], true, { size: 3 }, { contested: 'no scene' }]);
  assert.equal(page.console.error, originalError);
  assert.equal(listeners.size, 0);
});

test('leaks are reported with the original failure, and are not removed', { timeout: 10000 }, async () => {
  const { page, actors, values } = fakePage();
  const result = await runSuite(options, page, () => ({ defer }) => {
    defer(() => { throw new Error('delete failed'); });
    actors.set('leak', {});
    actors.delete('hero');
    page.game.scenes[0].tokens.set('second', {});
    values['core.dice'] = { d20: 'manual' };
    page.foundry.applications.instances.set('dialog', new (class RollDialog {})());
    throw new Error('roll failed');
  });
  assert.match(result.errors[0], /roll failed/);
  assert.match(result.cleanup[0], /^teardown failed: .*delete failed/);
  assert.deepEqual(result.cleanup.slice(1), ['open window: dialog (RollDialog)', 'added Actor: leak', 'missing Actor: hero',
    'added Token: scene/second', 'changed setting: core.dice']);
  assert.equal(result.confirmed, true);
  assert.ok(actors.has('leak'));
});

test('the sidebar\'s own token directory may open late, but not a popped-out one', { timeout: 10000 }, async () => {
  const { page } = fakePage();
  const element = {};
  page.ui = { placeables: { element } };
  const tab = { options: { directory: page.ui.placeables }, element: { parentElement: element } };
  const open = () => ({ check }) => { check('ok', true); page.foundry.applications.instances.set('tokens-tab', tab); };
  assert.deepEqual((await runSuite(options, page, open)).cleanup, []);
  page.foundry.applications.instances.delete('tokens-tab');
  const failing = context => { open()(context); context.check('total', false); };
  assert.deepEqual((await runSuite(options, page, () => failing)).checks.at(-1), { name: 'total', ok: false });
  page.foundry.applications.instances.delete('tokens-tab');
  tab.element.parentElement = {};
  assert.deepEqual((await runSuite(options, page, open)).cleanup, ['open window: tokens-tab (Object)']);
  page.foundry.applications.instances.delete('tokens-tab');
  assert.deepEqual((await runSuite(options, page, () => failing)).checks.at(-1).context.applications, [{ id: 'tokens-tab', name: 'Object', tabs: {} }]);
});

test('legacy ApplicationV1 windows are reported in failure context and cleanup, but initial ones are not leaks', { timeout: 10000 }, async () => {
  const { page } = fakePage();
  page.ui = { windows: { existing: new (class ExistingSheet {})() } };
  const result = await runSuite(options, page, () => ({ check }) => {
    page.ui.windows.legacy = new (class LegacySheet {
      _tabs = [{ group: 'primary', active: 'skills' }, { active: 'notes' }, { group: 'unset', active: null }];
    })();
    check('total', false);
  });
  assert.deepEqual(result.cleanup, ['open window: legacy (LegacySheet)']);
  assert.deepEqual(result.checks[0].context.applications, [
    { id: 'existing', name: 'ExistingSheet', tabs: {} },
    { id: 'legacy', name: 'LegacySheet', tabs: { primary: 'skills', 1: 'notes' } },
  ]);

  const clean = fakePage();
  clean.page.ui = { windows: {} };
  const closed = await runSuite(options, clean.page, () => ({ check, defer }) => {
    clean.page.ui.windows.legacy = new (class LegacySheet {})();
    defer(() => { delete clean.page.ui.windows.legacy; });
    check('ok', true);
  });
  assert.deepEqual(closed.cleanup, []);
});

test('saving a setting or fog for the first time is not a leak, but a changed value is', async () => {
  const { page, values } = fakePage();
  const saved = ['Setting', 'FogExploration'].map(documentName => Object.assign(new Map(), { documentName }));
  page.game.collections.push(...saved);
  const suite = restored => ({ check, defer }) => {
    check('ok', true);
    // Foundry keeps the document it created for a setting, even with the old value.
    for (const collection of saved) collection.set(`created-${restored}`, {});
    values['core.dice'] = { d20: 'manual' };
    if (restored) defer(() => { values['core.dice'] = { d20: '' }; });
  };
  assert.deepEqual((await runSuite(options, page, () => suite(true))).cleanup, []);
  assert.deepEqual((await runSuite(options, page, () => suite(false))).cleanup, ['changed setting: core.dice']);
});

test('a suite may require a player instead of a GM', async () => {
  const player = { ...options, role: 'player' };
  assert.match((await runSuite(player, fakePage().page, () => assert.fail('loaded'))).refused, /a GM, not a player/);
  assert.equal((await runSuite(player, fakePage({ user: { isGM: false } }).page, () => () => {})).refused, undefined);
  assert.match((await runSuite(player, fakePage({ user: null }).page, () => assert.fail('loaded'))).refused, /Wrong session/);
});

test('only the configured collections are compared, and unknown ones are refused', async () => {
  const suite = ({ page, actors }) => () => { actors.set('leak', {}); page.game.scenes[0].tokens.set('second', {}); };
  for (const [collections, cleanup] of [[['Token'], ['added Token: scene/second']], [['Actor'], ['added Actor: leak']], [[], []]]) {
    const fake = fakePage();
    assert.deepEqual((await runSuite({ ...options, collections }, fake.page, () => suite(fake))).cleanup, cleanup);
  }
  assert.match((await runSuite({ ...options, collections: ['Actors'] }, fakePage().page, () => assert.fail('loaded'))).refused, /unknown collection Actors\. Known: Actor,/);
});

test('allowed errors are ignored, but not when the suite itself throws them', async () => {
  const { page, listeners } = fakePage();
  const { errors } = await runSuite({ ...options, allowedErrors: ['^known', 'offline$'] }, page, () => () => {
    page.console.error('known problem');
    page.console.error('another problem');
    listeners.get('error')({ message: 'service offline' });
    throw 'known problem';
  });
  assert.deepEqual(errors, ['another problem', 'known problem']);
});

test('console errors, uncaught errors and rejections fail the suite', async () => {
  const { page, listeners } = fakePage();
  const { errors } = await runSuite(options, page, () => async ({ until }) => {
    page.console.error('bad', 1);
    listeners.get('error')({ message: 'uncaught' });
    listeners.get('unhandledrejection')({ reason: new Error('rejected') });
    assert.equal(await until(() => 'value'), 'value');
    await until(() => false, 10, 'the dialog');
  });
  assert.equal(errors[0], 'bad 1');
  assert.equal(errors[1], 'uncaught');
  assert.match(errors[2], /rejected/);
  assert.match(errors[3], /Timed out after 10 ms waiting for the dialog/);
});

test('failures keep the section, open windows and active tabs of the moment they happened', async () => {
  const { page } = fakePage();
  const windows = page.foundry.applications.instances;
  windows.set('journal', new (class JournalSheet { hasFrame = true; })());
  const applications = tab => [
    { id: 'journal', name: 'JournalSheet', tabs: {} },
    { id: 'sheet', name: 'CharacterSheet', tabs: { primary: tab } },
  ];
  const result = await runSuite(options, page, () => async ({ check, defer, section, until }) => {
    const sheet = new (class CharacterSheet { tabGroups = { primary: 'skills', unset: null }; })();
    windows.set('sheet', sheet);
    defer(() => { windows.delete('sheet'); page.console.error('late'); });
    assert.equal(await section('rolls', () => check('total', false) || 'value'), 'value');
    page.console.error('between');
    await section('sheet', async () => {
      sheet.tabGroups.primary = 'magic';
      await section('spells', () => { throw 'broke'; }).catch(error => assert.equal(error, 'broke'));
      page.console.error('after');
      try { await until(() => false, 1, 'the spell'); }
      finally { windows.delete('sheet'); }
    });
  });
  assert.deepEqual(result.checks, [{ name: 'total', ok: false, context: { section: 'rolls', applications: applications('skills') } }]);
  assert.deepEqual(result.errors.map(error => error.match(/between|after(?! 1)|the spell|late/)[0]), ['between', 'after', 'the spell', 'late']);
  assert.deepEqual(result.errorContexts, [
    { section: null, applications: applications('skills') },
    { section: 'sheet', applications: applications('magic') },
    { section: 'sheet', applications: applications('magic') },
    { section: 'teardown', applications: applications('').slice(0, 1) },
  ]);
  assert.deepEqual(result.cleanup, []);
});

test('an error thrown in a section keeps its context, whatever was thrown', async () => {
  for (const [thrown, message] of [[Object.freeze(new Error('broke')), /broke/], ['broke', /^broke$/], [undefined, /^undefined$/]]) {
    const { page } = fakePage();
    const { errors, errorContexts } = await runSuite(options, page, () => ({ section }) =>
      section('outer', () => section('inner', () => { throw thrown; })));
    assert.equal(errors.length, 1);
    assert.match(errors[0], message);
    assert.deepEqual(errorContexts, [{ section: 'inner', applications: [] }]);
  }
});

test('unreadable windows and teardown errors preserve the original error', { timeout: 10000 }, async () => {
  const { page } = fakePage();
  const windows = page.foundry.applications.instances;
  const result = await runSuite(options, page, () => ({ defer, section }) => {
    windows.set('broken', { get tabGroups() { throw new Error('unreadable'); } });
    windows.set('dialog', new (class RollDialog {})());
    defer(() => { windows.delete('broken'); windows.delete('dialog'); throw new Error('delete failed'); });
    return section('rolls', () => { throw new Error('roll failed'); });
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /roll failed/);
  assert.deepEqual(result.errorContexts, [{ section: 'rolls', applications: [{ id: 'dialog', name: 'RollDialog', tabs: {} }] }]);
  assert.equal(result.cleanup.length, 1);
  assert.match(result.cleanup[0], /^teardown failed: .*delete failed/);
});

test('a teardown failure keeps its context, next to the cleanup it belongs to', { timeout: 10000 }, async () => {
  const { page, actors } = fakePage();
  const windows = page.foundry.applications.instances;
  const result = await runSuite(options, page, () => ({ defer, section }) => {
    windows.set('sheet', new (class CharacterSheet { tabGroups = { primary: 'skills' }; })());
    actors.set('leak', {});
    defer(() => { windows.delete('sheet'); });
    defer(() => { throw new Error('delete failed'); });
    defer(() => section('reset', () => { throw new Error('reset failed'); }));
  });
  const applications = [{ id: 'sheet', name: 'CharacterSheet', tabs: { primary: 'skills' } }];
  assert.deepEqual(result.cleanup.map(text => text.match(/reset failed|delete failed|added Actor: leak/)?.[0]), ['reset failed', 'delete failed', 'added Actor: leak']);
  assert.deepEqual(result.cleanupContexts, [{ section: 'reset', applications }, { section: 'teardown', applications }, null]);
});

test('a rejection left floating belongs to the section it started in', async () => {
  const { page, listeners } = fakePage();
  // As in the browser: after the pending microtasks, before the next timer.
  const reject = message => process.nextTick(() => listeners.get('unhandledrejection')({ reason: new Error(message) }));
  const { errors, errorContexts } = await runSuite(options, page, () => async ({ section }) => {
    await section('first', () => reject('one'));
    await section('second', () => reject('two'));
    reject('three');
  });
  assert.deepEqual(errors.map(error => error.match(/one|two|three/)[0]), ['one', 'two', 'three']);
  assert.deepEqual(errorContexts.map(context => context?.section), ['first', 'second', undefined]);
});

test('an equal value thrown later does not get the context of the first', async () => {
  const suites = {
    'in a section': [({ section }) => section('second', () => { throw 'broke'; }), 'second'],
    'outside sections': [({ check }) => { check('caught', true); throw 'broke'; }, undefined],
  };
  for (const [name, [later, expected]] of Object.entries(suites)) {
    const { errorContexts } = await runSuite(options, fakePage().page, () => async context => {
      await context.section('first', () => { throw 'broke'; }).catch(() => {});
      await later(context);
    });
    assert.deepEqual(errorContexts.map(context => context?.section), [expected], name);
  }
});

test('logging a caught error keeps the section it was thrown in', async () => {
  const { page } = fakePage();
  const { errors, errorContexts } = await runSuite(options, page, () => async ({ section }) => {
    await section('rolls', () => { throw new Error('broke'); }).catch(error => page.console.error('Roll:', error));
    page.console.error('unrelated');
  });
  assert.match(errors[0], /^Roll: .*broke/);
  assert.deepEqual(errorContexts, [{ section: 'rolls', applications: [] }, null]);
});

test('every error has an entry in errorContexts, also one the runner adds', async () => {
  const { errors, errorContexts } = await runSuite(options, fakePage().page, () => ({ note }) => { note('size', 1n); });
  assert.match(errors[0], /Notes cannot be serialized/);
  assert.deepEqual(errorContexts, [null]);
});

test('suites cannot overlap, and a failed comparison is unconfirmed', async () => {
  const { page } = fakePage();
  let inner;
  await runSuite(options, page, () => async () => { inner = await runSuite(options, page, () => assert.fail('loaded')); });
  assert.match(inner.refused, /still running/);
  const result = await runSuite(options, page, () => () => { page.game.settings.get = () => { throw new Error('gone'); }; });
  assert.equal(result.confirmed, false);
  assert.match(result.cleanup[0], /could not be compared: gone/);
});

test('arguments select suites and limits', () => {
  const settings = { suites: { smoke: 'a', rolls: 'b' }, default: ['smoke'], timeout: 1000 };
  assert.deepEqual(testArguments([], settings), { names: ['smoke'], timeout: 1000, verbose: false, json: false, failFast: false });
  assert.deepEqual(testArguments(['--suite=rolls', '--suite', 'smoke', '--suite=rolls', '--timeout=5'], settings).names, ['rolls', 'smoke']);
  for (const [args, error] of [[['--suite=toString'], /Unknown suite/], [['--timeout=0'], /--timeout/], [['--timeout=x'], /--timeout/], [['--other'], /Usage/], [['smoke'], /Usage/]]) {
    assert.throws(() => testArguments(args, settings), error);
  }
});

// A project with suites, a session state file, and a Chromium that evaluates the
// sent expression against the fake page.
async function project(t, { page = fakePage().page, suites, urls = ['/game'], onEvaluate } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'foundry dev suites '));
  const base = 'http://127.0.0.1:32000';
  const sockets = new Set();
  const received = [];
  const server = createServer((_req, res) => res.end(JSON.stringify(urls.map(url => (
    { type: 'page', url: base + url, webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/` })))));
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    let data = Buffer.alloc(0);
    socket.on('data', async chunk => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 14 || (data[0] & 15) !== 1) return;
      const short = data[1] & 127;
      const [length, offset] = short === 126 ? [data.readUInt16BE(2), 4] : short === 127 ? [Number(data.readBigUInt64BE(2)), 10] : [short, 2];
      if (data.length < offset + 4 + length) return;
      const body = data.subarray(offset + 4, offset + 4 + length).map((byte, i) => byte ^ data[offset + i % 4]);
      data = Buffer.alloc(0);
      const { id, params } = JSON.parse(Buffer.from(body));
      received.push(params.expression);
      if (onEvaluate) return onEvaluate(socket);
      let result;
      try { result = { result: { value: await runInNewContext(params.expression, { window: page, page }) } }; }
      catch (error) { result = { exceptionDetails: { text: error.message } }; }
      const answer = Buffer.from(JSON.stringify({ id, result }));
      const header = Buffer.from(answer.length < 126 ? [129, answer.length] : [129, 126, answer.length >> 8, answer.length & 255]);
      socket.write(Buffer.concat([header, answer]));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, 'suites dir'));
  const paths = {};
  for (const [name, source] of Object.entries(suites)) {
    const file = name.includes('.') ? name : `${name}.mjs`;
    await writeFile(join(root, 'suites dir', file), source);
    if (!name.startsWith('lib')) paths[file.split('.')[0]] = `suites dir/${file}`;
  }
  const file = join(root, 'start-dev.json');
  const state = { pid: process.pid, ready: true, base, debugPort: server.address().port, world: 'example-dev' };
  const save = changes => writeFile(file, JSON.stringify({ ...state, ...changes }));
  await save({});
  const config = { packageType: 'system', packageId: 'example', worldSystem: 'example', foundryVersion: '14.999',
    test: { suites: paths, default: Object.keys(paths), settings: [], timeout: 5000, esbuild } };
  async function run(...args) {
    const output = { stdout: '', stderr: '' };
    const log = t.mock.method(console, 'log', text => { output.stdout += `${text}\n`; });
    const error = t.mock.method(console, 'error', text => { output.stderr += `${text}\n`; });
    try { return { code: await testSession(config, root, file, args), ...output }; }
    finally { log.mock.restore(); error.mock.restore(); }
  }
  return { root, run, save, received, file, config };
}

const bundling = { skip: !esbuild && 'esbuild is not on PATH', timeout: 20000 };
const passing = 'export default ({ check }) => { check("ok", true); };';

test('suites are bundled with their imports, in JavaScript and TypeScript', bundling, async t => {
  const { run } = await project(t, { suites: {
    'lib.ts': 'export const label = (name: string): string => `typed ${name}`;',
    'typed.ts': 'import { label } from "./lib"; export default async ({ check }: { check: Function }) => { check(label("suite"), true); };',
    plain: 'import { label } from "./lib.ts"; export default ({ check, note }) => { check(label("import"), true); note("unicode", "Zażółć"); };',
  } });
  const { code, stdout } = await run('--json');
  assert.equal(code, 0, stdout);
  const { suites } = JSON.parse(stdout);
  assert.deepEqual(suites.map(({ suite, status }) => [suite, status]), [['typed', 'passed'], ['plain', 'passed']]);
  assert.equal(suites[0].checks[0].name, 'typed suite');
  assert.deepEqual(suites[1].notes, { unicode: 'Zażółć' });
});

test('failures are named in text and JSON, and later suites still run', bundling, async t => {
  const { run } = await project(t, { suites: {
    failing: 'export default ({ check, skip }) => { check("total", false, "7, not 8"); skip("opponent", "no scene"); };',
    empty: 'export default () => {};', passing,
  } });
  const text = await run('--verbose');
  assert.equal(text.code, 1);
  assert.match(text.stderr, /FAILED failing: 0 of 1 checks passed\n {2}failed: total: 7, not 8\n {2}skipped: opponent: no scene/);
  assert.match(text.stderr, /recorded no checks/);
  assert.match(text.stdout, /PASSED passing: 1 of 1 checks passed\n {2}passed: ok/);
  const [empty] = JSON.parse((await run('--json', '--suite=empty')).stdout).suites;
  assert.deepEqual([empty.errors.length, empty.errorContexts], [1, [null]]);
  const json = await run('--json', '--suite=failing');
  assert.equal(json.code, 1);
  assert.equal(json.stderr, '');
  assert.equal(JSON.parse(json.stdout).suites[0].status, 'failed');
});

test('--fail-fast leaves the suites after an assertion, audit or teardown failure not run', bundling, async t => {
  for (const [failing, reason] of [
    ['({ check }) => { check("total", false); }', ({ checks }) => checks.some(({ ok }) => !ok)],
    ['({ check }) => { check("ok", true); page.game.actors.set(`leak${page.game.actors.size}`, {}); }', ({ cleanup }) => cleanup.includes('added Actor: leak1')],
    ['({ check, defer }) => { check("ok", true); defer(() => { throw new Error("delete failed"); }); }',
      ({ cleanup }) => /^teardown failed: .*delete failed/.test(cleanup[0])],
  ]) {
    const { run, received } = await project(t, { suites: { first: passing, failing: `export default ${failing};`, last: passing } });
    const stopped = await run('--json', '--fail-fast');
    assert.equal(stopped.code, 1);
    const { suites } = JSON.parse(stopped.stdout);
    assert.deepEqual(suites.map(({ status }) => status), ['passed', 'failed', 'not-run']);
    assert.ok(reason(suites[1]), stopped.stdout);
    assert.equal(received.length, 2);
    const full = await run('--json');
    assert.equal(full.code, 1);
    assert.deepEqual(JSON.parse(full.stdout).suites.map(({ status }) => status), ['passed', 'failed', 'passed']);
  }
});

test('the context of a failure is reported in text and JSON', bundling, async t => {
  const { run } = await project(t, { suites: { failing: `export default ({ check, defer, section }) => section('rolls', () => {
    const windows = window.foundry.applications.instances;
    windows.set('sheet', new (class CharacterSheet { tabGroups = { primary: 'skills', side: 'notes' }; })());
    windows.set('dialog', new (class RollDialog {})());
    defer(() => { windows.delete('sheet'); windows.delete('dialog'); throw 'stuck'; });
    check('total', false, '7, not 8');
    throw 'broke';
  });` } });
  const { stderr } = await run();
  const line = ' {4}section: rolls; open: CharacterSheet \\(primary=skills, side=notes\\), RollDialog\\n';
  assert.match(stderr, new RegExp(` {2}failed: total: 7, not 8\\n${line} {2}error: broke\\n${line} {2}cleanup: teardown failed: stuck\\n {4}section: teardown\\n`));
  const [suite] = JSON.parse((await run('--json')).stdout).suites;
  const context = { section: 'rolls', applications: [
    { id: 'sheet', name: 'CharacterSheet', tabs: { primary: 'skills', side: 'notes' } }, { id: 'dialog', name: 'RollDialog', tabs: {} },
  ] };
  assert.deepEqual(suite.checks, [{ name: 'total', ok: false, detail: '7, not 8', context }]);
  assert.deepEqual([suite.errors, suite.errorContexts], [['broke'], [context]]);
  assert.deepEqual([suite.cleanup, suite.cleanupContexts], [['teardown failed: stuck'], [{ section: 'teardown', applications: [] }]]);
});

test('problems before a suite is sent say that nothing ran', bundling, async t => {
  const { run, save, received, config } = await project(t, { suites: { passing, broken: 'import "./missing.mjs"; export default () => {};' } });
  const refused = async (code, reason, ...args) => {
    const { stdout } = await run('--json', ...args);
    const report = JSON.parse(stdout);
    assert.match(report.error, reason);
    assert.match(report.error, /No suite was run/);
    assert.doesNotMatch(report.error, /Cleanup/);
    assert.ok(report.suites.every(({ status }) => status === 'not-run'));
    assert.equal((await run(...args)).code, code);
  };
  await refused(1, /Cannot bundle .*broken\.mjs: [^]*missing\.mjs/);
  await refused(1, /Unknown suite/, '--suite=other');
  await save({ ready: false });
  await refused(1, /not ready/, '--suite=passing');
  await save({ pid: 2 ** 30 });
  await refused(2, /Stale state file/, '--suite=passing');
  await save({ debugPort: 1 });
  await refused(1, /Cannot reach Chromium/, '--suite=passing');
  assert.equal(received.length, 0);
  await save({ world: 'other' });
  await refused(1, /Wrong session: the world is example-dev, not other/, '--suite=passing');
  await save({});
  config.test.allowedErrors = ['('];
  await refused(1, /Invalid development\.test\.allowedErrors/, '--suite=passing');
  config.test = null;
  await refused(1, /No suites are configured/);
});

test('only approved worlds are tested, whatever FOUNDRY_WORLD says', bundling, async t => {
  // The tab is in the overridden world, so nothing but the list refuses it.
  const { page } = fakePage({ world: { id: 'my-campaign' } });
  const { run, save, received, config } = await project(t, { page, suites: { passing, broken: 'import "./missing.mjs";' } });
  await save({ world: 'my-campaign' });
  const override = process.env.FOUNDRY_WORLD;
  t.after(() => {
    if (override === undefined) delete process.env.FOUNDRY_WORLD;
    else process.env.FOUNDRY_WORLD = override;
  });
  config.test.allowedWorlds = ['example-dev', 'example-qa'];
  for (const world of ['my-campaign', 'example-dev']) {
    process.env.FOUNDRY_WORLD = world;
    // The broken suite would fail to bundle if it were loaded.
    const { code, stdout } = await run('--json');
    assert.equal(code, 1);
    const report = JSON.parse(stdout);
    assert.match(report.error, /world my-campaign is not in development\.test\.allowedWorlds: example-dev, example-qa\.[^]*No suite was run/);
    assert.deepEqual(report.suites.map(({ status }) => status), ['not-run', 'not-run']);
  }
  assert.equal(received.length, 0);
  for (const allowed of [['example-dev', 'my-campaign'], null, undefined]) {
    config.test.allowedWorlds = allowed;
    assert.equal((await run('--suite=passing')).code, 0);
  }
  assert.equal(received.length, 3);
});

test('only a single game tab is used', bundling, async t => {
  for (const urls of [[], ['/join'], ['/game', '/game']]) {
    const { run, received } = await project(t, { suites: { passing }, urls });
    const { code, stderr } = await run();
    assert.equal(code, 1);
    assert.match(stderr, /Expected one Foundry tab.*\nNo suite was run/);
    assert.equal(received.length, 0);
  }
});

test('a lost connection or a timeout leaves cleanup unconfirmed and stops the run', bundling, async t => {
  for (const [onEvaluate, args, reason] of [
    [socket => socket.destroy(), [], /Browser (connection closed|command failed)/], [() => {}, ['--timeout=100'], /timed out/],
  ]) {
    const { run } = await project(t, { suites: { first: passing, second: passing }, onEvaluate });
    const { code, stdout } = await run('--json', ...args);
    assert.equal(code, 1);
    const report = JSON.parse(stdout);
    assert.deepEqual(report.suites.map(({ status }) => status), ['failed', 'not-run']);
    assert.match(report.suites[0].error, reason);
    assert.match(report.suites[0].error, /Cleanup unconfirmed/);
  }
});

test('a failed comparison stops the run without --fail-fast', bundling, async t => {
  const { run } = await project(t, { suites: {
    first: 'export default ({ check }) => { check("ok", true); page.game.collections = null; };', second: passing,
  } });
  const { code, stdout } = await run('--json');
  assert.equal(code, 1);
  const { suites } = JSON.parse(stdout);
  assert.deepEqual(suites.map(({ status }) => status), ['failed', 'not-run']);
  assert.match(suites[0].error, /Cleanup unconfirmed/);
});

test('an interrupt during a suite leaves cleanup unconfirmed', bundling, async t => {
  // The tab never answers, not even to close the connection.
  const { root, config } = await project(t, { suites: { passing }, onEvaluate: () => child.kill('SIGINT') });
  const git = join(root, 'git');
  await writeFile(git, `#!${process.execPath}\nconsole.log(${JSON.stringify(root)});`, { mode: 0o755 });
  const configPath = join(root, 'config.json');
  await writeFile(configPath, JSON.stringify({ ...config, git, browserProfile: 'chromium' }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./start-dev.mjs', import.meta.url)), configPath, 'test']);
  t.after(() => child.kill('SIGKILL'));
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  assert.equal(await new Promise(resolve => child.once('close', resolve)), 1, stderr);
  assert.match(stderr, /Interrupted\. Cleanup unconfirmed/);
});

test('a suite without a default export function is reported', bundling, async t => {
  const { root, run } = await project(t, { suites: { wrong: 'export const suite = 1;' } });
  assert.match(await bundleSuite(esbuild, root, 'suites dir/wrong.mjs'), /foundryDevSuite/);
  const { code, stderr } = await run();
  assert.equal(code, 1);
  assert.match(stderr, /no default export function/);
});

test('startup errors are reported apart from passing suites and do not change the exit code', bundling, async t => {
  const { run, save, config } = await project(t, { suites: { smoke: passing, rolls: passing } });
  await save({ startup: { complete: true, errors: ['startup failed', 'second startup'] } });
  const json = await run('--json');
  assert.equal(json.code, 0);
  assert.equal(json.stderr, '');
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.startup, { status: 'errors', errors: ['startup failed', 'second startup'] });
  assert.deepEqual(report.suites.map(({ status }) => status), ['passed', 'passed']);
  const text = await run();
  assert.equal(text.code, 0);
  assert.equal((text.stdout + text.stderr).match(/^Startup:/gm)?.length, 1);
  assert.match(text.stderr, /Startup: errors \(2\)\.\n {2}error: startup failed\n {2}error: second startup/);
  assert.match(text.stdout, /PASSED smoke/);
  assert.match(text.stdout, /PASSED rolls/);
  // allowedErrors applies to suites only.
  config.test.allowedErrors = ['.'];
  const allowed = await run('--json');
  assert.equal(allowed.code, 0);
  assert.deepEqual(JSON.parse(allowed.stdout).startup, { status: 'errors', errors: ['startup failed', 'second startup'] });
});

test('startup report distinguishes clean, incomplete and unknown records', bundling, async t => {
  const { run, save } = await project(t, { suites: { passing } });
  const report = async () => JSON.parse((await run('--json')).stdout).startup;
  await save({ startup: { complete: true, errors: [] } });
  assert.deepEqual(await report(), { status: 'clean', errors: [] });
  const clean = await run();
  assert.equal(clean.code, 0);
  assert.match(clean.stdout, /Startup: clean\./);
  await save({ startup: { complete: false, errors: [] } });
  assert.deepEqual(await report(), { status: 'incomplete', errors: [] });
  const incompleteEmpty = await run();
  assert.match(incompleteEmpty.stderr, /Startup: incomplete \(0 errors\)\./);
  await save({ startup: { complete: false, errors: ['early'] } });
  assert.deepEqual(await report(), { status: 'incomplete', errors: ['early'] });
  const incomplete = await run();
  assert.match(incomplete.stderr, /Startup: incomplete \(1 error\)\.\n {2}error: early/);
  await save({ startup: null });
  assert.deepEqual(await report(), { status: 'unknown', errors: [] });
  await save({ startup: undefined });
  assert.deepEqual(await report(), { status: 'unknown', errors: [] });
  const unknown = await run();
  assert.match(unknown.stderr, /Startup: unknown/);
});

test('start-dev test does not invent a startup report before reading a ready session', bundling, async t => {
  const { run, save } = await project(t, { suites: { passing } });
  const inspect = async (...args) => {
    const { code, stdout, stderr } = await run('--json', ...args);
    const report = JSON.parse(stdout);
    assert.equal(report.startup, null);
    assert.doesNotMatch(stdout + stderr, /^Startup:/m);
    return code;
  };
  assert.equal(await inspect('--suite=other'), 1);
  await save({ ready: false });
  assert.equal(await inspect('--suite=passing'), 1);
  await save({ pid: 2 ** 30 });
  assert.equal(await inspect('--suite=passing'), 2);
  const text = await run();
  assert.equal(text.code, 2);
  assert.doesNotMatch(text.stdout + text.stderr, /^Startup:/m);
});

test('startup omission notes are not counted as errors in text', bundling, async t => {
  const { run, save } = await project(t, { suites: { passing } });
  const errors = [...Array.from({ length: 100 }, (_, index) => `startup ${index}`), '… 10 more errors were left out.'];
  await save({ startup: { complete: true, errors } });
  const text = await run();
  assert.equal(text.code, 0);
  assert.match(text.stderr, /Startup: errors \(100\)\./);
  assert.match(text.stderr, /^ {2}… 10 more errors were left out\.$/m);
  assert.doesNotMatch(text.stderr, /error: … 10 more/);
  const report = JSON.parse((await run('--json')).stdout);
  assert.equal(report.startup.status, 'errors');
  assert.equal(report.startup.errors.length, 101);
});

test('startup errors stay separate from errors during a suite', bundling, async t => {
  const { run, save } = await project(t, { suites: {
    first: passing,
    second: 'export default ({ check }) => { page.console.error("during suite"); check("ok", true); };',
  } });
  await save({ startup: { complete: true, errors: ['before ready'] } });
  const { code, stdout } = await run('--json');
  assert.equal(code, 1);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.startup, { status: 'errors', errors: ['before ready'] });
  assert.equal(report.suites[0].status, 'passed');
  assert.equal(report.suites[1].status, 'failed');
  assert.ok(report.suites[1].errors.some(error => /during suite/.test(error)));
  assert.ok(report.suites[1].errors.every(error => !/before ready/.test(error)));
});
