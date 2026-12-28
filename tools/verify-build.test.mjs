import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXAMPLE = process.env.VERIFY_BUILD_EXAMPLE
  ?? fileURLToPath(new URL('../docs/examples/verify-build.mjs', import.meta.url));
const { verifyManifest } = await import(pathToFileURL(EXAMPLE));

async function output(t) {
  const root = await mkdtemp(join(tmpdir(), 'verify-build-output-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function touch(root, path, contents = '') {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, contents);
}

async function snapshot(dir) {
  const result = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [child, value] of Object.entries(await snapshot(path))) {
        result[join(entry.name, child)] = value;
      }
    } else {
      const info = await stat(path);
      result[entry.name] = { contents: await readFile(path, 'utf8'), mtimeMs: info.mtimeMs };
    }
  }
  return result;
}

const MANIFEST = {
  esmodules: ['module/example.js'],
  styles: ['styles/example.css'],
  languages: [{ lang: 'en', path: 'lang/en.json' }],
  packs: [{ name: 'example', path: 'packs/example' }],
};

const CODE_FILES = {
  'module/example.js': 'export const example = true;\n',
  'styles/example.css': 'body {}\n',
  'lang/en.json': '{}\n',
};

const PACK_FILES = {
  'packs/example/CURRENT': 'MANIFEST-000001\n',
};

async function project(t, { manifest = MANIFEST, codeFiles = CODE_FILES, packFiles = PACK_FILES, fail } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'verify-build-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'tools'), { recursive: true });
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
  await mkdir(join(root, 'temp'), { recursive: true });
  await cp(EXAMPLE, join(root, 'tools', 'verify-build.mjs'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(
    join(root, 'node_modules', '.bin', 'vite'),
    `#!${process.execPath}\nimport '../../tools/build-code.mjs';\n`,
    { mode: 0o755 },
  );
  await writeFile(join(root, 'tools', 'build-code.mjs'), `
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
${fail === 'code' ? 'process.exit(2);' : ''}
const outDir = process.argv[process.argv.indexOf('--outDir') + 1];
for (const [path, contents] of Object.entries(${JSON.stringify(codeFiles)})) {
  const target = join(outDir, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}
await writeFile(join(outDir, 'system.json'), ${JSON.stringify(JSON.stringify(manifest))});
`);
  await writeFile(join(root, 'tools', 'build-packs.mjs'), `
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
${fail === 'packs' ? 'process.exit(3);' : ''}
const outDir = process.argv[process.argv.indexOf('--outDir') + 1];
for (const [path, contents] of Object.entries(${JSON.stringify(packFiles)})) {
  const target = join(outDir, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}
`);
  for (const [path, contents] of Object.entries({
    'build/module/example.js': 'live module\n',
    'build/styles/example.css': 'live style\n',
    'build/lang/en.json': '{"live":true}\n',
    'build/system.json': '{"id":"live"}\n',
    'build/packs/example/CURRENT': 'live pack\n',
  })) {
    await touch(root, path, contents);
  }
  return root;
}

function runExample(root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'tools', 'verify-build.mjs')], {
      cwd: root,
      env: { ...process.env, TMPDIR: join(root, 'temp') },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

test('verifies declared manifest files and pack directories', async t => {
  const root = await output(t);
  await touch(root, 'module/example.js');
  await touch(root, 'scripts/extra.js');
  await touch(root, 'styles/example.css');
  await touch(root, 'lang/en.json');
  await mkdir(join(root, 'packs/example'), { recursive: true });
  await mkdir(join(root, 'packs/default-name'), { recursive: true });
  const manifest = {
    esmodules: ['module/example.js', 'https://cdn.example/module.js'],
    scripts: ['scripts/extra.js'],
    styles: ['styles/example.css', { src: 'styles/example.css' }],
    languages: [{ lang: 'en', path: 'lang/en.json' }],
    packs: [{ name: 'example', path: 'packs/example' }, { name: 'default-name' }],
  };
  await writeFile(join(root, 'system.json'), JSON.stringify(manifest));
  assert.deepEqual(await verifyManifest(root, 'system.json'), [
    'scripts/extra.js',
    'module/example.js',
    'styles/example.css',
    'styles/example.css',
    'lang/en.json',
    'packs/example',
    'packs/default-name',
  ]);
});

test('reports missing and escaping manifest paths', async t => {
  const root = await output(t);
  await touch(root, 'live/module.js');
  await touch(root, 'module/example.js');
  const manifest = {
    esmodules: ['module/example.js', '../live/module.js', '/module/example.js'],
    styles: ['styles/missing.css'],
    languages: [{ path: 'lang/missing.json' }],
    packs: [{ name: 'missing', path: 'packs/missing' }],
  };
  await writeFile(join(root, 'system.json'), JSON.stringify(manifest));
  await assert.rejects(verifyManifest(root, 'system.json'), error => {
    assert.match(error.message, /esmodules\[1\].*outside the output directory/);
    assert.match(error.message, /esmodules\[2\].*outside the output directory/);
    assert.match(error.message, /styles\/missing\.css.*missing/);
    assert.match(error.message, /lang\/missing\.json.*missing/);
    assert.match(error.message, /packs\/missing.*missing/);
    return true;
  });
});

test('requires readable manifests and the right output types', async t => {
  const root = await output(t);
  await assert.rejects(verifyManifest(root), /cannot read built manifest system\.json/);
  await writeFile(join(root, 'system.json'), '{');
  await assert.rejects(verifyManifest(root), /cannot read built manifest system\.json/);
  await touch(root, 'module/example.js');
  await mkdir(join(root, 'packs/example'), { recursive: true });
  await writeFile(join(root, 'system.json'), JSON.stringify({
    esmodules: ['packs/example'],
    packs: [{ name: 'example', path: 'module/example.js' }],
    languages: [{ path: '' }],
  }));
  await assert.rejects(verifyManifest(root), error => {
    assert.match(error.message, /esmodules\[0\].*not a file/);
    assert.match(error.message, /packs\[0\].*not a directory/);
    assert.match(error.message, /languages\[0\]\.path: must be a nonempty string/);
    return true;
  });
  await touch(root, 'module/example.js');
  await writeFile(join(root, 'module.json'), JSON.stringify({ esmodules: ['module/example.js'] }));
  assert.deepEqual(await verifyManifest(root, 'module.json'), ['module/example.js']);
});

test('builds and verifies in a temporary directory without touching live output', async t => {
  const root = await project(t);
  const live = await snapshot(join(root, 'build'));
  const result = await runExample(root);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /verify-build: verified 4 manifest path\(s\) in system\.json/);
  assert.deepEqual(await readdir(join(root, 'temp')), []);
  assert.deepEqual(await snapshot(join(root, 'build')), live);
});

test('a missing asset fails and still removes temporary output', async t => {
  const root = await project(t, {
    manifest: MANIFEST,
    codeFiles: {
      'module/example.js': CODE_FILES['module/example.js'],
      'lang/en.json': CODE_FILES['lang/en.json'],
    },
  });
  const live = await snapshot(join(root, 'build'));
  const result = await runExample(root);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /styles\[0\] \(styles\/example\.css\) is missing/);
  assert.deepEqual(await readdir(join(root, 'temp')), []);
  assert.deepEqual(await snapshot(join(root, 'build')), live);
});

test('a failed build stops verification and still removes temporary output', async t => {
  const root = await project(t, { fail: 'packs' });
  const live = await snapshot(join(root, 'build'));
  const result = await runExample(root);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /packs build failed with exit code 3/);
  assert.deepEqual(await readdir(join(root, 'temp')), []);
  assert.deepEqual(await snapshot(join(root, 'build')), live);
});
