#!/usr/bin/env node
// Example isolated build verification for a Foundry VTT system or module.
//
// Copy this file to tools/verify-build.mjs in your project and adapt the code
// build command, manifest name and pack source directory below. It builds code
// and compiles packs into a temporary directory, checks that every file and
// pack directory declared by the built manifest exists there, and removes the
// temporary directory on success and failure. The live output directory is
// never used, so it is safe while a world runs.
//
// Add "verify:build": "node tools/verify-build.mjs" to package.json, then run
// `npm run verify:build` or `yarn verify:build` in an installation that uses
// node_modules.

import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Use 'module.json' in a module.
const manifestName = 'system.json';

// Directory of pack sources, relative to the project root. Set to null when
// there are no packs. Each subdirectory is compiled to packs/<name> below.
const packSourceDir = 'src/packs';

// The code build receives the temporary output directory and must write the
// manifest and all code there. Calling the local Vite executable works with
// npm and Yarn projects whose dependencies are installed in node_modules.
const codeBuild = outDir => [
  join(root, 'node_modules', '.bin', 'vite'),
  ['build', '--outDir', outDir],
];

const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function declaredPaths(manifest) {
  const paths = [];
  const prefixes = manifest.id ? [`systems/${manifest.id}/`, `modules/${manifest.id}/`] : [];
  const add = (value, source, kind) => {
    if (typeof value !== 'string' || value === '') {
      paths.push({ source, kind, problem: 'must be a nonempty string' });
      return;
    }
    if (REMOTE.test(value)) return;
    let path = value.replace(/^\.\//, '');
    if (prefixes.length > 0) {
      const prefix = prefixes.find(candidate => path.startsWith(candidate));
      if (prefix) path = path.slice(prefix.length);
    } else {
      path = path.replace(/^(?:systems|modules)\/[^/]+\//, '');
    }
    paths.push({ path, declared: value, source, kind });
  };
  for (const field of ['scripts', 'esmodules']) {
    for (const [index, path] of (manifest[field] ?? []).entries()) {
      add(path, `${field}[${index}]`, 'file');
    }
  }
  for (const [index, style] of (manifest.styles ?? []).entries()) {
    add(typeof style === 'string' ? style : style?.src, `styles[${index}]`, 'file');
  }
  for (const [index, language] of (manifest.languages ?? []).entries()) {
    add(language?.path, `languages[${index}].path`, 'file');
  }
  for (const [index, pack] of (manifest.packs ?? []).entries()) {
    const path = pack?.path ?? (typeof pack?.name === 'string' ? `packs/${pack.name}` : undefined);
    add(path, `packs[${index}].path`, 'directory');
    if (pack?.banner != null) add(pack.banner, `packs[${index}].banner`, 'file');
  }
  if (manifest.background != null) add(manifest.background, 'background', 'file');
  for (const [index, media] of (manifest.media ?? []).entries()) {
    if (media?.url != null) add(media.url, `media[${index}].url`, 'file');
    if (media?.thumbnail != null) add(media.thumbnail, `media[${index}].thumbnail`, 'file');
  }
  return paths;
}

// Checks the built manifest and returns the local paths it declares.
export async function verifyManifest(outDir, manifestFile = manifestName) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(outDir, manifestFile), 'utf8'));
  } catch (error) {
    throw new Error(`cannot read built manifest ${manifestFile}: ${error.message}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`built manifest ${manifestFile} is not a JSON object`);
  }
  const base = resolve(outDir);
  const realBase = await realpath(base);
  const verified = [];
  const problems = [];
  for (const { path, declared, source, kind, problem } of declaredPaths(manifest)) {
    if (problem) {
      problems.push(`${source}: ${problem}`);
      continue;
    }
    const target = resolve(base, path);
    const inside = relative(base, target);
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      problems.push(`${source} (${declared}) is outside the output directory`);
      continue;
    }
    let resolved;
    try {
      resolved = await realpath(target);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        problems.push(`${source} (${declared}) is missing`);
        continue;
      }
      throw error;
    }
    const realInside = relative(realBase, resolved);
    if (!realInside || realInside === '..' || realInside.startsWith(`..${sep}`) || isAbsolute(realInside)) {
      problems.push(`${source} (${declared}) points outside the output directory`);
      continue;
    }
    const info = await stat(resolved);
    const rightType = kind === 'directory' ? info.isDirectory() : info.isFile();
    if (!rightType) {
      problems.push(`${source} (${declared}) is not a ${kind}`);
      continue;
    }
    verified.push(path);
  }
  if (problems.length > 0) {
    throw new Error(`manifest ${manifestFile} has invalid paths:\n  ${problems.join('\n  ')}`);
  }
  return verified;
}

async function compilePacks(outDir) {
  if (!packSourceDir) return;
  const sourceDir = join(root, packSourceDir);
  let entries;
  try {
    entries = await readdir(sourceDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const packs = entries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  if (packs.length === 0) return;
  const { compilePack } = await import('@foundryvtt/foundryvtt-cli');
  for (const pack of packs) {
    const destination = join(outDir, 'packs', pack);
    try {
      await compilePack(join(sourceDir, pack), destination, { yaml: true, recursive: true, log: false });
    } catch (error) {
      throw new Error(`packs build failed for ${pack}: ${error.message}`);
    }
  }
}

function run(step, command, args) {
  const env = { ...process.env };
  delete env.FOUNDRY_ADMIN_PASSWORD;
  delete env.FOUNDRY_ADMIN_USERNAME;
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw new Error(`${step} build could not run: ${result.error.message}`);
  if (result.status !== 0) {
    const reason = result.signal ? `signal ${result.signal}` : `exit code ${result.status}`;
    throw new Error(`${step} build failed with ${reason}`);
  }
}

async function main() {
  const outDir = await mkdtemp(join(tmpdir(), 'verify-build-'));
  try {
    console.log('verify-build: code build');
    const [command, args] = codeBuild(outDir);
    run('code', command, args);
    if (packSourceDir) {
      console.log('verify-build: packs build');
      await compilePacks(outDir);
    }
    const verified = await verifyManifest(outDir, manifestName);
    console.log(`verify-build: verified ${verified.length} manifest path(s) in ${manifestName}`);
  } catch (error) {
    console.error(`verify-build: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
