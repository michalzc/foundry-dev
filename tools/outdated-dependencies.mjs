import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Prints a warning when the dependencies in a project's node_modules are not those in
// its lock file. Git does not keep file times, so this compares the lock file's contents
// with the record the package manager leaves in node_modules. The shell hook runs it on
// every entry: it only reads files, and says nothing about a project it cannot judge.

function read(path) {
  try { return readFileSync(path, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Whether two lock file entries describe the same package. The entry in the project's
// lock file may lack fields that the installed one has, or name another registry.
function samePackage(a, b) {
  if (a.version !== b.version) return false;
  const field = ['integrity', 'resolved'].find(name => a[name] && b[name]);
  return !field || a[field] === b[field];
}

// npm records the installed packages as another lock file, without the project itself
// and optional packages it did not install, such as those for other platforms.
function npmMatches(lock, record) {
  const { packages: locked } = JSON.parse(lock);
  // Lock files from npm 6 and older describe packages differently.
  if (!locked) return true;
  const installed = record === null ? {} : JSON.parse(record).packages;
  return Object.keys(installed).every(path => locked[path])
    && Object.entries(locked).every(([path, entry]) => path === ''
      || (installed[path] ? samePackage(entry, installed[path]) : entry.optional));
}

// Yarn 1 records the lock file's entries as { "name@range": "resolved URL" }.
function yarnMatches(lock, record) {
  // Yarn 2 and later use another format and record.
  if (!lock.includes('# yarn lockfile v1')) return true;
  const locked = {};
  let patterns = [];
  for (const line of lock.split(/\r?\n/)) {
    if (/^[^\s#].*:$/.test(line)) {
      patterns = line.match(/"[^"]*"|[^\s",:]+/g).map(pattern => pattern.replaceAll('"', ''));
      for (const pattern of patterns) locked[pattern] = '';
    }
    const resolved = /^ {2}resolved "(.*)"$/.exec(line);
    if (resolved) for (const pattern of patterns) locked[pattern] = resolved[1];
  }
  return isDeepStrictEqual(locked, record === null ? {} : JSON.parse(record).lockfileEntries);
}

const managers = [
  { lockFile: 'package-lock.json', recordFile: '.package-lock.json', matches: npmMatches, install: 'npm install' },
  { lockFile: 'yarn.lock', recordFile: '.yarn-integrity', matches: yarnMatches, install: 'yarn install' },
];

// The package manager whose install is out of date, or undefined. With several lock
// files one current install is enough; otherwise prefers a manager that has installed.
function outdated(root) {
  const candidates = [];
  for (const manager of managers) {
    const lock = read(join(root, manager.lockFile));
    if (lock === null) continue;
    const record = read(join(root, 'node_modules', manager.recordFile));
    if (manager.matches(lock, record)) return undefined;
    candidates.push({ ...manager, installed: record !== null });
  }
  return candidates.find(({ installed }) => installed) ?? candidates[0];
}

try {
  const manager = outdated(process.argv[2]);
  if (manager) console.error(`Installed dependencies do not match ${manager.lockFile}. Run: ${manager.install}`);
} catch { /* For example a lock file with merge conflicts. */ }
