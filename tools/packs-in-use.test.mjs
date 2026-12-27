import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, packsInUse } from './packs-in-use.mjs';

const HOST_PIDS = 'pid:[4026531836]';
// Not in a build sandbox, which has its own PID namespace.
const seesHost = await readlink('/proc/self/ns/pid').catch(() => null) === HOST_PIDS;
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
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  return new Promise(resolve => child.once('close', code => resolve({ code, stdout, stderr })));
}

async function inspect(...args) {
  const { code, stdout, stderr } = await run('--json', ...args);
  assert.equal(stderr, '');
  return { code, ...JSON.parse(stdout) };
}

test('names only the packs another process holds open', { skip: process.platform !== 'linux' }, async t => {
  const root = await packs(t);
  // Leftover LOCK files alone do not count.
  assert.deepEqual(await packsInUse(root), []);
  assert.deepEqual(await run(root), { code: 0, stdout: '', stderr: '' });
  if (seesHost) assert.deepEqual(await inspect(root), { code: 0, status: 'idle', packs: [] });
  const holder = spawn(process.execPath, ['-e', 'require("fs").openSync(process.argv[1]); console.log("open"); setInterval(() => {}, 1000)', join(root, 'weapons', 'LOCK')]);
  t.after(() => holder.kill('SIGKILL'));
  await new Promise(resolve => holder.stdout.once('data', resolve));
  assert.deepEqual(await packsInUse(root), ['weapons']);
  const refused = await run(root);
  assert.deepEqual(refused, {
    code: 1,
    stdout: '',
    stderr: `Foundry has weapons open in ${root}. Return the world to Setup, or run start-dev restart-world.\n`,
  });
  if (seesHost) assert.deepEqual(await inspect(root), { code: 1, status: 'in-use', packs: ['weapons'] });
  else assert.equal((await inspect(root)).status, 'unavailable');
  const closed = new Promise(resolve => holder.once('exit', resolve));
  holder.kill('SIGKILL');
  await closed;
  assert.equal((await run(root)).code, 0);
});

test('accepts a missing directory, and refuses wrong usage', async t => {
  const root = await packs(t);
  assert.deepEqual(await run(join(root, 'missing')), { code: 0, stdout: '', stderr: '' });
  const usage = 'Usage: foundry-packs-in-use <packs-directory>\n';
  for (const args of [[], [root, root], ['--unknown']]) {
    assert.deepEqual(await run(...args), { code: 2, stdout: '', stderr: usage }, args.join(' '));
  }
  const file = join(root, 'weapons', 'LOCK');
  assert.deepEqual(await run(file), { code: 2, stdout: '', stderr: `Not a directory: ${file}\n` });
});

test('warns instead of failing where /proc does not exist', async t => {
  const root = await packs(t);
  const warnings = t.mock.method(console, 'error', () => {});
  assert.equal(await main([root], join(root, 'no-proc')), 0);
  assert.deepEqual(warnings.mock.calls.map(call => call.arguments), [['Warning: cannot check for open packs without /proc.']]);
});

test('--json tells a missing directory from one it cannot check', async t => {
  const root = await packs(t);
  assert.deepEqual(await inspect(join(root, 'missing')), { code: 0, status: 'missing', packs: [] });
  const { reason, ...file } = await inspect(join(root, 'weapons', 'LOCK'));
  assert.deepEqual(file, { code: 3, status: 'unavailable' });
  assert.match(reason, /Not a directory/);
  for (const args of [['--json'], ['--json', ''], ['--json', '--unknown'], ['--json', root, root], [root, '--json']]) {
    const { code, stdout } = await run(...args);
    assert.deepEqual({ code, stdout }, { code: 2, stdout: '' }, args.join(' '));
  }
});

test('--help describes both forms', async () => {
  const { code, stdout, stderr } = await run('--help');
  assert.deepEqual({ code, stderr }, { code: 0, stderr: '' });
  assert.match(stdout, /^Usage: foundry-packs-in-use \[--json\] <packs-directory>\n/);
  assert.match(stdout, /unavailable/);
});

// A /proc of the host with one process, 42, that has `open` files, and the given
// table of file locks.
async function fakeProc(t, locks = '', open = []) {
  const proc = await mkdtemp(join(tmpdir(), 'proc '));
  t.after(() => rm(proc, { recursive: true, force: true }));
  for (const pid of ['self', '42']) {
    await mkdir(join(proc, pid, 'fd'), { recursive: true });
    await symlink('/dev/null', join(proc, pid, 'fd', '0'));
  }
  for (const [index, target] of open.entries()) await symlink(target, join(proc, '42', 'fd', String(index + 1)));
  await mkdir(join(proc, 'self', 'ns'));
  await symlink(HOST_PIDS, join(proc, 'self', 'ns', 'pid'));
  await writeFile(join(proc, 'locks'), locks);
  return proc;
}

async function inspectWith(t, root, proc) {
  const log = t.mock.method(console, 'log', () => {});
  const code = await main(['--json', root], proc);
  const [line] = log.mock.calls.at(-1).arguments;
  log.mock.restore();
  return { code, ...JSON.parse(line) };
}

async function assertUnavailable(t, root, proc) {
  const { reason, ...result } = await inspectWith(t, root, proc);
  assert.deepEqual(result, { code: 3, status: 'unavailable' });
  assert.ok(reason);
}

test('--json reports a check that could not finish as unavailable, not idle', async t => {
  const root = await packs(t);
  assert.deepEqual(await inspectWith(t, root, await fakeProc(t)), { code: 0, status: 'idle', packs: [] });

  await assertUnavailable(t, root, join(root, 'no-proc'));

  const unreadableProcess = await fakeProc(t);
  await rm(join(unreadableProcess, '42', 'fd'), { recursive: true });
  await writeFile(join(unreadableProcess, '42', 'fd'), '');
  await assertUnavailable(t, root, unreadableProcess);

  // A process that ended during the check holds nothing.
  const endedProcess = await fakeProc(t);
  await rm(join(endedProcess, '42', 'fd'), { recursive: true });
  assert.equal((await inspectWith(t, root, endedProcess)).status, 'idle');

  await rm(join(root, 'spells', 'LOCK'));
  await symlink('LOCK', join(root, 'spells', 'LOCK'));
  await assertUnavailable(t, root, await fakeProc(t));
});

test("--json sees a pack locked by another user's process", async t => {
  const root = await packs(t);
  const { ino } = await stat(join(root, 'weapons', 'LOCK'));
  const proc = await fakeProc(t, `1: FLOCK  ADVISORY  WRITE 7 00:2f:1 0 EOF\n2: POSIX  ADVISORY  WRITE 99 00:2f:${ino} 0 EOF\n`);
  assert.deepEqual(await inspectWith(t, root, proc), { code: 1, status: 'in-use', packs: ['weapons'] });
  await rm(join(proc, 'locks'));
  await assertUnavailable(t, root, proc);
});

async function assertInUse(t, directory, open, names) {
  const proc = await fakeProc(t, '', open);
  assert.deepEqual(await inspectWith(t, directory, proc), { code: 1, status: 'in-use', packs: names }, directory);
}

test('--json finds packs at any depth, and names them by their path', async t => {
  const root = await realpath(await packs(t));
  const nested = join(root, 'not-a-pack', 'weapons');
  await mkdir(nested);
  await writeFile(join(nested, 'LOCK'), '');
  await symlink(root, join(nested, 'loop'));
  const open = [join(root, 'weapons', 'LOCK'), join(nested, 'LOCK')];
  await assertInUse(t, root, open.slice(1), ['not-a-pack/weapons']);
  await assertInUse(t, root, open, ['not-a-pack/weapons', 'weapons']);
  await rm(join(nested, 'loop'));
  await assertInUse(t, nested, open, ['.']);
  assert.equal((await inspectWith(t, join(root, 'spells'), await fakeProc(t, '', open))).status, 'idle');
});

test('--json cannot tell from inside a PID namespace', async t => {
  const root = await packs(t);
  const proc = await fakeProc(t);
  await rm(join(proc, 'self', 'ns', 'pid'));
  await assertUnavailable(t, root, proc);
  await symlink('pid:[4026532000]', join(proc, 'self', 'ns', 'pid'));
  await assertUnavailable(t, root, proc);
  assert.equal((await inspectWith(t, join(root, 'missing'), proc)).status, 'missing');
});

test('--json sees a pack whose files were deleted while it was open', async t => {
  const root = await realpath(await packs(t));
  const elsewhere = await realpath(await packs(t));
  await symlink(join(elsewhere, 'spells'), join(root, 'linked'));
  const deleted = (...path) => `${join(...path, 'LOCK')} (deleted)`;
  // The LOCK alone, the whole pack, and a pack behind a link.
  await rm(join(root, 'weapons', 'LOCK'));
  await assertInUse(t, root, [deleted(root, 'weapons'), deleted(root, 'gone'), deleted(elsewhere, 'spells')], ['gone', 'linked', 'weapons']);
  await rm(join(elsewhere, 'spells'), { recursive: true });
  await assertInUse(t, root, [deleted(elsewhere, 'spells')], ['linked']);
  assert.equal((await inspectWith(t, root, await fakeProc(t, '', [deleted(elsewhere, 'weapons'), deleted(`${root}-other`, 'weapons')]))).status, 'idle');
});

test('--json names a linked pack by its entry, not by its target', async t => {
  const root = await realpath(await packs(t));
  const elsewhere = await realpath(await packs(t));
  await symlink(join(elsewhere, 'weapons'), join(root, 'armour'));
  await symlink('spells', join(root, 'magic'));
  await assertInUse(t, root, [join(elsewhere, 'weapons', 'LOCK')], ['armour']);
  await assertInUse(t, root, [join(root, 'spells', 'LOCK')], ['magic', 'spells']);
});
