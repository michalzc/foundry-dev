import { readFile, readdir, readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

async function names(directory, tolerate = () => {}) {
  try { return await readdir(directory); } catch (error) { tolerate(error); return []; }
}

// Names of the packs under `directory` whose LevelDB LOCK file a process, such as
// a running Foundry, holds open. A LOCK file also exists after a database closes,
// and opening a locked database to test it would rotate its LOG file, so this reads
// /proc instead. The open files of other users' processes cannot be listed. With
// `strict`, their locks count too, and any other failure that could hide an open
// pack throws instead of being skipped.
export async function packsInUse(directory, proc = '/proc', { strict = false } = {}) {
  const except = (...codes) => error => { if (strict && !codes.includes(error.code)) throw error; };
  const locks = new Set();
  const notPack = except('ENOENT', 'ENOTDIR');
  for (const pack of await names(directory, except())) {
    try { locks.add(await realpath(join(directory, pack, 'LOCK'))); } catch (error) { notPack(error); }
  }
  if (!locks.size) return [];
  const used = new Set();
  const closedOrDenied = except('ENOENT', 'ESRCH', 'EACCES', 'EPERM');
  await Promise.all((await names(proc, except())).filter(pid => /^\d+$/.test(pid)).map(async pid => {
    for (const fd of await names(join(proc, pid, 'fd'), closedOrDenied)) {
      try {
        const target = await readlink(join(proc, pid, 'fd', fd));
        if (locks.has(target)) used.add(basename(dirname(target)));
      } catch (error) { closedOrDenied(error); }
    }
  }));
  if (strict) {
    // LevelDB locks LOCK while open. Compare inodes only: some file systems, such
    // as Btrfs, report another device number here than in stat.
    const table = await readFile(join(proc, 'locks'), 'utf8');
    const locked = new Set([...table.matchAll(/ [0-9a-f]+:[0-9a-f]+:(\d+) /g)].map(match => match[1]));
    for (const lock of locks) {
      if (locked.has(String((await stat(lock, { bigint: true })).ino))) used.add(basename(dirname(lock)));
    }
  }
  return [...used].sort();
}

async function inspect(directory, proc) {
  try {
    let found;
    try { found = await stat(directory); }
    catch (error) {
      if (error.code === 'ENOENT') return { status: 'missing', packs: [] };
      throw error;
    }
    if (!found.isDirectory()) throw new Error(`Not a directory: ${directory}`);
    if (!(await names(join(proc, 'self', 'fd'))).length) throw new Error('Cannot check for open packs without /proc.');
    const packs = await packsInUse(directory, proc, { strict: true });
    return { status: packs.length ? 'in-use' : 'idle', packs };
  } catch (error) {
    return { status: 'unavailable', reason: error.message };
  }
}

const JSON_EXIT_CODES = { idle: 0, missing: 0, 'in-use': 1, unavailable: 3 };

// Exit codes: 0 no pack is open, 1 a pack is open, 2 wrong usage, and with --json
// 3 the check could not be made.
export async function main(args = process.argv.slice(2), proc = '/proc') {
  const usage = 'Usage: foundry-packs-in-use <packs-directory>';
  if (args.length === 1 && args[0] === '--help') {
    console.log(`${usage}\nExits 1 and names the packs if a process, such as Foundry, has any open.`);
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
    console.error(usage);
    return 2;
  }
  const directory = resolve(args[0]);
  let found;
  try { found = await stat(directory); }
  catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  if (!found.isDirectory()) {
    console.error(`Not a directory: ${directory}`);
    return 2;
  }
  if (!(await names(join(proc, 'self', 'fd'))).length) {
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
