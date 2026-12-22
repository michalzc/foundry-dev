import { readdir, readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

async function names(directory) {
  try { return await readdir(directory); } catch { return []; }
}

// Names of the packs under `directory` whose LevelDB LOCK file a process, such as
// a running Foundry, holds open. A LOCK file also exists after a database closes,
// and opening a locked database to test it would rotate its LOG file, so this reads
// /proc instead. Processes of other users cannot be inspected.
export async function packsInUse(directory, proc = '/proc') {
  const locks = new Set();
  for (const pack of await names(directory)) {
    try { locks.add(await realpath(join(directory, pack, 'LOCK'))); } catch { /* Not a pack. */ }
  }
  if (!locks.size) return [];
  const used = new Set();
  await Promise.all((await names(proc)).filter(pid => /^\d+$/.test(pid)).map(async pid => {
    for (const fd of await names(join(proc, pid, 'fd'))) {
      try {
        const target = await readlink(join(proc, pid, 'fd', fd));
        if (locks.has(target)) used.add(basename(dirname(target)));
      } catch { /* Closed meanwhile. */ }
    }
  }));
  return [...used].sort();
}

// Exit codes: 0 no pack is open, 1 a pack is open, 2 wrong usage.
export async function main(args = process.argv.slice(2), proc = '/proc') {
  const usage = 'Usage: foundry-packs-in-use <packs-directory>';
  if (args.length === 1 && args[0] === '--help') {
    console.log(`${usage}\nExits 1 and names the packs if a process, such as Foundry, has any open.`);
    return 0;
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
