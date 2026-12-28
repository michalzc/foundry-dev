import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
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

function buildScript(files, exitCode, linkPacksTo) {
  return `import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
${exitCode ? `process.exit(${exitCode});` : ''}
const outDir = process.argv[process.argv.indexOf('--outDir') + 1];
${linkPacksTo ? `await symlink(${JSON.stringify(linkPacksTo)}, join(outDir, 'packs'), 'dir');` : ''}
for (const [path, contents] of Object.entries(${JSON.stringify(files)})) {
  const target = join(outDir, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}
`;
}

async function project(t, { manifest = MANIFEST, codeFiles = CODE_FILES, fail, linkPacks = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'verify-build-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'tools'), { recursive: true });
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
  await mkdir(join(root, 'temp'), { recursive: true });
  await touch(root, 'src/packs/example/Sample.yml', "_key: '!items!sample0000000001'\n_id: sample0000000001\nname: Sample\n");
  await cp(EXAMPLE, join(root, 'tools', 'verify-build.mjs'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(
    join(root, 'node_modules', '.bin', 'vite'),
    `#!${process.execPath}\nimport '../../tools/build-code.mjs';\n`,
    { mode: 0o755 },
  );
  await writeFile(join(root, 'tools', 'build-code.mjs'), buildScript(
    { ...codeFiles, 'system.json': JSON.stringify(manifest) },
    fail === 'code' ? 2 : undefined,
    linkPacks ? join(root, 'build', 'packs') : undefined,
  ));
  // A real project pack script with this interface would replace live output.
  await writeFile(join(root, 'tools', 'build-packs.mjs'), `
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
await writeFile(join(process.cwd(), 'build', 'packs', 'example', 'CURRENT'), 'overwritten\\n');
process.exit(99);
`);
  const cli = join(root, 'node_modules', '@foundryvtt', 'foundryvtt-cli');
  await mkdir(cli, { recursive: true });
  await writeFile(join(cli, 'package.json'), JSON.stringify({
    name: '@foundryvtt/foundryvtt-cli',
    type: 'module',
    exports: './index.mjs',
  }));
  await writeFile(join(cli, 'index.mjs'), `
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function compilePack(source, destination) {
  if (${JSON.stringify(fail === 'packs')}) throw new Error('pack compilation failed');
  const entries = await readdir(source);
  await mkdir(destination, { recursive: true });
  await writeFile(join(destination, 'CURRENT'), \`MANIFEST-\${entries.length}\\n\`);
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

async function runIsolated(t, options) {
  const root = await project(t, options);
  const live = await snapshot(join(root, 'build'));
  const result = await runExample(root);
  assert.deepEqual(await readdir(join(root, 'temp')), []);
  assert.deepEqual(await snapshot(join(root, 'build')), live);
  return result;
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

test('verifies package-local image assets and ignores remote URLs', async t => {
  const root = await output(t);
  await touch(root, 'assets/banner.png');
  await touch(root, 'assets/background.png');
  await touch(root, 'assets/media.png');
  await mkdir(join(root, 'packs/example'), { recursive: true });
  const manifest = {
    id: 'example',
    background: 'systems/example/assets/background.png',
    packs: [{ name: 'example', path: 'packs/example', banner: 'systems/example/assets/banner.png' }],
    media: [{ url: 'https://example.com/banner.png', thumbnail: 'assets/media.png' }],
  };
  await writeFile(join(root, 'system.json'), JSON.stringify(manifest));
  assert.deepEqual(await verifyManifest(root), [
    'packs/example',
    'assets/banner.png',
    'assets/background.png',
    'assets/media.png',
  ]);
});

test('verifies module quickstart images and rejects the wrong package namespace', async t => {
  const root = await output(t);
  await touch(root, 'assets/background.png');
  await touch(root, 'assets/cover.png');
  const manifest = {
    id: 'example',
    type: 'module',
    quickstart: {
      world: {
        background: 'modules/example/assets/background.png',
        cover: 'modules/example/assets/cover.png',
      },
    },
  };
  await writeFile(join(root, 'module.json'), JSON.stringify(manifest));
  assert.deepEqual(await verifyManifest(root, 'module.json'), [
    'assets/background.png',
    'assets/cover.png',
  ]);
  await rm(join(root, 'assets/cover.png'));
  await assert.rejects(
    verifyManifest(root, 'module.json'),
    /quickstart\.world\.cover \(modules\/example\/assets\/cover\.png\) is missing/,
  );
  await writeFile(join(root, 'system.json'), JSON.stringify({
    id: 'example',
    background: 'modules/example/assets/background.png',
  }));
  await assert.rejects(
    verifyManifest(root),
    /background: references modules\/example\/ \(expected systems\/example\/\)/,
  );
});

test('reports missing and escaping manifest paths', async t => {
  const root = await output(t);
  await touch(root, 'live/module.js');
  await touch(root, 'module/example.js');
  const manifest = {
    id: 'test',
    esmodules: ['module/example.js', '../live/module.js', '/module/example.js'],
    styles: ['styles/missing.css'],
    languages: [{ path: 'lang/missing.json' }],
    packs: [{ name: 'missing', path: 'packs/missing', banner: 'systems/test/assets/missing-banner.png' }],
    background: 'systems/test/assets/missing-background.png',
  };
  await writeFile(join(root, 'system.json'), JSON.stringify(manifest));
  await assert.rejects(verifyManifest(root, 'system.json'), error => {
    assert.match(error.message, /esmodules\[1\].*outside the output directory/);
    assert.match(error.message, /esmodules\[2\].*outside the output directory/);
    assert.match(error.message, /styles\/missing\.css.*missing/);
    assert.match(error.message, /lang\/missing\.json.*missing/);
    assert.match(error.message, /packs\[0\]\.path.*packs\/missing.*missing/);
    assert.match(error.message, /packs\[0\]\.banner.*systems\/test\/assets\/missing-banner\.png.*missing/);
    assert.match(error.message, /background.*systems\/test\/assets\/missing-background\.png.*missing/);
    return true;
  });
});

test('rejects symlinks that resolve outside the output directory', async t => {
  const root = await output(t);
  const outside = await output(t);
  await touch(outside, 'module/example.js');
  await symlink(join(outside, 'module'), join(root, 'module'), 'dir');
  await writeFile(join(root, 'system.json'), JSON.stringify({ esmodules: ['module/example.js'] }));
  await assert.rejects(
    verifyManifest(root),
    /esmodules\[0\] \(module\/example\.js\) points outside the output directory/,
  );
});

test('rejects a manifest symlink outside the output directory', async t => {
  const root = await output(t);
  const outside = await output(t);
  await touch(outside, 'system.json', JSON.stringify({ esmodules: [] }));
  await symlink(join(outside, 'system.json'), join(root, 'system.json'));
  await assert.rejects(verifyManifest(root), /built manifest system\.json points outside the output directory/);
});

test('requires readable manifests and the right output types', async t => {
  const root = await output(t);
  await assert.rejects(verifyManifest(root), /cannot read built manifest system\.json/);
  await writeFile(join(root, 'system.json'), '{');
  await assert.rejects(verifyManifest(root), /cannot read built manifest system\.json/);
  await writeFile(join(root, 'system.json'), 'null');
  await assert.rejects(verifyManifest(root), /is not a JSON object/);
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
  const result = await runIsolated(t);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /verify-build: verified 4 manifest path\(s\) in system\.json/);
});

test('a missing asset fails and still removes temporary output', async t => {
  const result = await runIsolated(t, {
    codeFiles: {
      'module/example.js': CODE_FILES['module/example.js'],
      'lang/en.json': CODE_FILES['lang/en.json'],
    },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /styles\[0\] \(styles\/example\.css\) is missing/);
});

test('a missing declared image fails verification and still cleans up', async t => {
  const result = await runIsolated(t, {
    manifest: {
      ...MANIFEST,
      id: 'example',
      background: 'systems/example/assets/missing-background.png',
    },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /background \(systems\/example\/assets\/missing-background\.png\) is missing/);
});

test('a code build leaving a symlinked packs directory cannot touch live packs', async t => {
  const result = await runIsolated(t, { linkPacks: true });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /packs build destination is a symlink/);
});

test('a failed code build stops verification and still removes temporary output', async t => {
  const result = await runIsolated(t, { fail: 'code' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /code build failed with exit code 2/);
});

test('a failed pack build stops verification and still removes temporary output', async t => {
  const result = await runIsolated(t, { fail: 'packs' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /packs build failed for example: pack compilation failed/);
});
