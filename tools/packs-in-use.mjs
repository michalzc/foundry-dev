import { readFile, readdir, readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// A LOCK file also exists after a database closes, and opening a locked database to
// test it would rotate its LOG file, so the checks read /proc instead.

// What to do with a failed step: skip it, or throw unless it has one of the codes.
const skipAny = () => {};
const skipOnly = (...codes) => error => { if (!codes.includes(error.code)) throw error; };

async function entries(directory, onError, options) {
  try { return await readdir(directory, options); } catch (error) { onError(error); return []; }
}

// The files that processes hold open, as far as this user may list them.
async function openFiles(proc, onListError, onProcessError) {
  const files = new Set();
  await Promise.all((await entries(proc, onListError)).filter(pid => /^\d+$/.test(pid)).map(async pid => {
    for (const fd of await entries(join(proc, pid, 'fd'), onProcessError)) {
      try { files.add(await readlink(join(proc, pid, 'fd', fd))); } catch (error) { onProcessError(error); }
    }
  }));
  return files;
}

// Names of the packs directly under `directory` whose LevelDB LOCK file a process,
// such as a running Foundry, holds open. Skips whatever it cannot read.
export async function packsInUse(directory, proc = '/proc') {
  const locks = new Set();
  for (const pack of await entries(directory, skipAny)) {
    try { locks.add(await realpath(join(directory, pack, 'LOCK'))); } catch { /* Not a pack. */ }
  }
  if (!locks.size) return [];
  const open = await openFiles(proc, skipAny, skipAny);
  const used = [...locks].filter(lock => open.has(lock));
  return [...new Set(used.map(lock => basename(dirname(lock))))].sort();
}

const missing = skipOnly('ENOENT', 'ENOTDIR');

// The directories in and under `root`, by real path, with their names: paths relative
// to `root`, or `.` for itself. Follows links, but lists each directory once, so loops end.
async function directoriesIn(root) {
  const directories = new Map([[await realpath(root), ['.']]]);
  // Directories added on the way are visited too.
  for (const [directory, [name]] of directories) {
    for (const entry of await entries(directory, missing, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      let target;
      try { target = await realpath(path); }
      catch (error) {
        missing(error);
        if (!entry.isSymbolicLink()) continue;
        // The pack behind a dangling link may have been deleted while it was open.
        target = resolve(directory, await readlink(path));
      }
      directories.set(target, [...directories.get(target) ?? [], join(name, entry.name)]);
    }
  }
  return directories;
}

// Inodes of all locked files, also those of other users' processes. Without device
// numbers: some file systems, such as Btrfs, report another one here than in stat.
async function lockedInodes(proc) {
  const table = await readFile(join(proc, 'locks'), 'utf8');
  return new Set([...table.matchAll(/ [0-9a-f]+:[0-9a-f]+:(\d+) /g)].map(match => match[1]));
}

// The names, in `directories`, of the pack whose LOCK was deleted while `file` was open.
function deletedPack(file, directories) {
  const suffix = '/LOCK (deleted)';
  if (!file.endsWith(suffix)) return [];
  const pack = file.slice(0, -suffix.length);
  if (directories.has(pack)) return directories.get(pack);
  // The pack's directory is gone too: name it after the nearest one that is left.
  for (let parent = dirname(pack); parent !== dirname(parent); parent = dirname(parent)) {
    if (directories.has(parent)) return [join(directories.get(parent)[0], pack.slice(parent.length + 1))];
  }
  return [];
}

// Like packsInUse, but finds packs at any depth, deleted ones and those locked by other
// users' processes, and throws on any failure that could hide an open pack.
async function allPacksInUse(directory, proc) {
  const directories = await directoriesIn(directory);
  const open = await openFiles(proc, skipOnly(), skipOnly('ENOENT', 'ESRCH', 'EACCES', 'EPERM'));
  const locked = await lockedInodes(proc);
  const used = new Set();
  const use = names => { for (const name of names) used.add(name); };
  for (const [path, names] of directories) {
    let lock;
    try { lock = await realpath(join(path, 'LOCK')); } catch (error) { missing(error); continue; }
    if (open.has(lock) || locked.has(String((await stat(lock, { bigint: true })).ino))) use(names);
  }
  for (const file of open) use(deletedPack(file, directories));
  return [...used].sort();
}

// What rules out a check of `directory`: 'missing', 'not-a-directory', 'no-proc' or null.
async function obstacle(directory, proc) {
  let found;
  try { found = await stat(directory); }
  catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
  if (!found.isDirectory()) return 'not-a-directory';
  return (await entries(join(proc, 'self', 'fd'), skipAny)).length ? null : 'no-proc';
}

// PROC_PID_INIT_INO in Linux's include/linux/proc_ns.h, the same on every machine.
const HOST_PID_NAMESPACE = 'pid:[4026531836]';

async function inspect(directory, proc) {
  try {
    const problem = await obstacle(directory, proc);
    if (problem === 'missing') return { status: 'missing', packs: [] };
    if (problem === 'not-a-directory') throw new Error(`Not a directory: ${directory}`);
    if (problem === 'no-proc') throw new Error('Cannot check for open packs without /proc.');
    if (await readlink(join(proc, 'self', 'ns', 'pid')) !== HOST_PID_NAMESPACE) {
      throw new Error("Cannot see the host's processes from inside a container or sandbox (a separate PID namespace).");
    }
    const packs = await allPacksInUse(directory, proc);
    return { status: packs.length ? 'in-use' : 'idle', packs };
  } catch (error) {
    return { status: 'unavailable', reason: error.message };
  }
}

const JSON_EXIT_CODES = { idle: 0, missing: 0, 'in-use': 1, unavailable: 3 };

const HELP = `Usage: foundry-packs-in-use [--json] <packs-directory>
Exits 1 and names the packs if a process, such as Foundry, has any open.
With --json, prints {"status", "packs"} for packs at any depth. The status is idle or
missing (exit 0), in-use (1), or unavailable (3, with a "reason") if it cannot check.`;

// Exit codes: 0 no pack is open, 1 a pack is open, 2 wrong usage, and with --json
// 3 the check could not be made.
export async function main(args = process.argv.slice(2), proc = '/proc') {
  if (args.length === 1 && args[0] === '--help') {
    console.log(HELP);
    return 0;
  }
  if (args[0] === '--json') {
    if (args.length !== 2 || !args[1] || args[1].startsWith('-')) {
      console.error('Usage: foundry-packs-in-use --json <packs-directory>');
      return 2;
    }
    const result = await inspect(resolve(args[1]), proc);
    console.log(JSON.stringify(result));
    return JSON_EXIT_CODES[result.status];
  }
  if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
    console.error('Usage: foundry-packs-in-use <packs-directory>');
    return 2;
  }
  const directory = resolve(args[0]);
  const problem = await obstacle(directory, proc);
  if (problem === 'missing') return 0;
  if (problem === 'not-a-directory') {
    console.error(`Not a directory: ${directory}`);
    return 2;
  }
  if (problem === 'no-proc') {
    console.error('Warning: cannot check for open packs without /proc.');
    return 0;
  }
  const used = await packsInUse(directory, proc);
  if (!used.length) return 0;
  console.error(`Foundry has ${used.join(', ')} open in ${directory}. Return the world to Setup, or run start-dev restart-world.`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; })
    .catch(error => { console.error(error.message); process.exitCode = 2; });
}
