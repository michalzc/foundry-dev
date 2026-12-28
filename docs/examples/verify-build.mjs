#!/usr/bin/env node
// Example isolated build verification for a Foundry VTT system or module.
//
// Copy this file to tools/verify-build.mjs in your project and adapt the build
// commands below. It compiles code and compendia into a temporary directory,
// checks that every file and pack directory declared by the built manifest
// exists there, and removes the temporary directory on success and failure.
// The live output directory is never used, so it is safe while a world runs.
//
// Add "verify:build": "node tools/verify-build.mjs" to package.json, then run
// `npm run verify:build` or `yarn verify:build`.

import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Use 'module.json' in a module.
const manifestName = 'system.json';

// Each step receives the temporary output directory and returns the command
// and arguments to run. The commands must write everything below that
// directory, including the manifest. Calling local executables works with
// both npm and Yarn.
const codeBuild = outDir => [
  join(root, 'node_modules', '.bin', 'vite'),
  ['build', '--outDir', outDir],
];
const packsBuild = outDir => [
  process.execPath,
  [join(root, 'tools', 'build-packs.mjs'), '--outDir', outDir],
];
const builds = [
  ['code', codeBuild],
  ['packs', packsBuild],
];

const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function declaredPaths(manifest) {
  const paths = [];
  const add = (value, source, kind) => {
    if (typeof value !== 'string' || value === '') {
      paths.push({ source, kind, problem: 'must be a nonempty string' });
    } else if (!REMOTE.test(value)) {
      paths.push({ path: value.replace(/^\.\//, ''), source, kind });
    }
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
  }
  return paths;
}

// Checks the built manifest and returns the local paths it declares.
export async function verifyManifest(outDir, manifestFile = 'system.json') {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(outDir, manifestFile), 'utf8'));
  } catch (error) {
    throw new Error(`cannot read built manifest ${manifestFile}: ${error.message}`);
  }
  const base = resolve(outDir);
  const verified = [];
  const problems = [];
  for (const { path, source, kind, problem } of declaredPaths(manifest)) {
    if (problem) {
      problems.push(`${source}: ${problem}`);
      continue;
    }
    const target = resolve(base, path);
    const inside = relative(base, target);
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      problems.push(`${source} (${path}) is outside the output directory`);
      continue;
    }
    let info;
    try {
      info = await stat(target);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        problems.push(`${source} (${path}) is missing`);
        continue;
      }
      throw error;
    }
    const rightType = kind === 'directory' ? info.isDirectory() : info.isFile();
    if (!rightType) {
      problems.push(`${source} (${path}) is not a ${kind}`);
      continue;
    }
    verified.push(path);
  }
  if (problems.length > 0) {
    throw new Error(`manifest ${manifestFile} has invalid paths:\n  ${problems.join('\n  ')}`);
  }
  return verified;
}

function run(step, command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw new Error(`${step} build could not run: ${result.error.message}`);
  if (result.status !== 0) {
    const reason = result.signal ? `signal ${result.signal}` : `exit code ${result.status}`;
    throw new Error(`${step} build failed with ${reason}`);
  }
}

async function main() {
  const outDir = await mkdtemp(join(tmpdir(), 'verify-build-'));
  try {
    for (const [step, build] of builds) {
      const [command, args] = build(outDir);
      console.log(`verify-build: ${step} build`);
      run(step, command, args);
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
