import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, packsInUse } from './packs-in-use.mjs';

const script = fileURLToPath(new URL('./packs-in-use.mjs', import.meta.url));

async function packs(t) {
  const root = await mkdtemp(join(tmpdir(), 'open packs '));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['weapons', 'spells']) {
    await mkdir(join(root, name));
    await writeFile(join(root, name, 'LOCK'), '');
  }
  await mkdir(join(root, 'not-a-pack'));
  return root;
}

function run(...args) {
  const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  return new Promise(resolve => child.once('close', code => resolve({ code, stderr })));
}

test('names only the packs another process holds open', { skip: process.platform !== 'linux' }, async t => {
  const root = await packs(t);
  // Leftover LOCK files alone do not count.
  assert.deepEqual(await packsInUse(root), []);
  assert.deepEqual(await run(root), { code: 0, stderr: '' });
  const holder = spawn(process.execPath, ['-e', 'require("fs").openSync(process.argv[1]); console.log("open"); setInterval(() => {}, 1000)', join(root, 'weapons', 'LOCK')]);
  t.after(() => holder.kill('SIGKILL'));
  await new Promise(resolve => holder.stdout.once('data', resolve));
  assert.deepEqual(await packsInUse(root), ['weapons']);
  const refused = await run(root);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Foundry has weapons open in .*open packs /);
  const closed = new Promise(resolve => holder.once('exit', resolve));
  holder.kill('SIGKILL');
  await closed;
  assert.equal((await run(root)).code, 0);
});

test('accepts a missing directory, and refuses wrong usage', async t => {
  const root = await packs(t);
  assert.equal((await run(join(root, 'missing'))).code, 0);
  for (const args of [[], [root, root], ['--unknown'], [join(root, 'weapons', 'LOCK')]]) {
    assert.equal((await run(...args)).code, 2, args.join(' '));
  }
});

test('warns instead of failing where /proc does not exist', async t => {
  const root = await packs(t);
  const warnings = t.mock.method(console, 'error', () => {});
  assert.equal(await main([root], join(root, 'no-proc')), 0);
  assert.match(warnings.mock.calls[0].arguments[0], /cannot check/);
});
