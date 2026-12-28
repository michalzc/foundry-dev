import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activateModule, browserError, browserLines, browserWebGL, buildTracker, controlRequest, controlServer, createWorldRequest, enableBrowserModule, executable, followBrowser, foundryClient, holdsFiles, joinBrowserWorld, joinWorld, lineSplitter, linkPackage, main, plainText, port, readState, reloadBrowser, reloadSession, reportStatus, restartSession, SESSION_SWITCH, SESSION_VARIABLE, shutDownBrowserWorld, shutDownWorld, stackFrame, startupRecorder, stateFile, stopStaleSession, waitForBuild, watchPatterns, webglAvailable, writeState } from './start-dev.mjs';

async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'foundry dev launcher '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function command(path, source) {
  await writeFile(path, `#!${process.execPath}\n${source}`);
  await chmod(path, 0o755);
}

function runNode(args, options) {
  const child = spawn(process.execPath, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  return new Promise(resolve => child.once('close', code => resolve({ code, stdout, stderr })));
}

async function unusedPort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return value;
}

test('discovers executable names and explicit paths, rejecting a missing override', async t => {
  const root = await temporary(t);
  const browser = join(root, 'chromium-browser');
  await command(browser, '');
  assert.equal(await executable(['chromium', 'chromium-browser'], { PATH: root }), browser);
  assert.equal(await executable([browser], { PATH: '' }), browser);
  await assert.rejects(executable([join(root, 'missing')], { PATH: root }), /Executable not found/);
  assert.equal(port(undefined, 9222), 9222);
  for (const value of ['abc', '0', '65536', '1.5']) assert.throws(() => port(value), /Invalid port/);
});

test('system link is repeatable and refuses to replace unrelated data', async t => {
  const root = await temporary(t);
  const build = join(root, 'build');
  const data = join(root, 'data');
  await mkdir(build);
  await linkPackage(data, build, 'system', 'flexible-d6');
  await linkPackage(data, build, 'system', 'flexible-d6');
  const other = join(root, 'other');
  await mkdir(other);
  await assert.rejects(linkPackage(data, other, 'system', 'flexible-d6'), /does not point/);
});

test('Foundry HTTP client preserves cookies and sends same-origin POST requests without following redirects', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(302, { Location: '/setup', 'Set-Cookie': 'session=test; HttpOnly; SameSite=Strict' });
      res.end();
    } else {
      assert.equal(req.headers.cookie, 'session=test');
      assert.equal(req.headers.origin, `http://${req.headers.host}`);
      assert.equal(req.headers['content-type'], 'application/json');
      res.end('{}');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = foundryClient(`http://127.0.0.1:${server.address().port}`);
  assert.equal((await request('/')).status, 302);
  assert.equal((await request('/create', { action: 'createWorld' })).status, 200);
});

// A project with fake npm, git, Foundry and Chromium executables, which record what they do in `events`.
async function sessionFixture(t, packageType, foundryVersion) {
  const root = await temporary(t);
  await mkdir(join(root, 'tools'));
  await mkdir(join(root, 'bin'));
  await copyFile(new URL('./start-dev.mjs', import.meta.url), join(root, 'tools', 'start-dev.mjs'));
  await command(join(root, 'bin', 'git'), `console.log(${JSON.stringify(root)});`);
  const configPath = join(root, 'config.json');
  await writeFile(configPath, JSON.stringify({
    packageType, packageId: 'example-package', worldId: 'example-world',
    worldTitle: 'Example Development', worldSystem: 'example-system', outputDirectory: 'output with spaces',
    buildCommand: ['npm', 'compile', '--custom'], watchCommand: ['npm', 'watch', '--custom'],
    browserProfile: '.dev/chromium', port: 32000, debugPort: 9222, foundryVersion,
    foundryLauncher: join(root, 'bin', 'start-foundry'), browserArgs: ['--enable-gpu'],
  }));
  await command(join(root, 'bin', 'npm'), `
const fs = require('node:fs');
fs.appendFileSync('events', process.argv.slice(2).join(' ') + '\\n');
if (process.argv[2] === 'watch') {
  // Rebuilds whenever the file "edit" changes; a build of "broken" fails.
  const read = () => fs.existsSync('edit') ? fs.readFileSync('edit', 'utf8') : '';
  let last = read();
  const rebuild = () => {
    const text = read();
    console.log('\\nbuild started...');
    setTimeout(() => {
      if (text.includes('broken')) return console.error('Build failed with 1 error:\\n\\n\\x1b[31m[PARSE_ERROR] \\x1b[0mUnexpected token\\n    at parse (/tool/parser.js:1:2)');
      fs.appendFileSync('events', 'built ' + text + '\\n');
      console.log('built in 300ms.');
    }, 300);
  };
  rebuild();
  setInterval(() => { const text = read(); if (text !== last) { last = text; rebuild(); } }, 50);
} else {
  if (fs.existsSync('slow-build')) { fs.appendFileSync('events', 'slow build\\n'); setInterval(() => {}, 1000); return; }
  if (fs.existsSync('broken-pack')) { console.error('\x1b[31mInvalid pack\x1b[39m\\n    at compile (/tool/packs.js:1:2)'); process.exit(3); }
  fs.mkdirSync('output with spaces', { recursive: true });
}
`);
  await command(join(root, 'bin', 'start-foundry'), `
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const manifest = path.join(process.env.FOUNDRY_DATA_PATH, 'Data/worlds/example-world/world.json');
const needs = name => fs.existsSync('needs-' + name);
let active = Boolean(process.env.FOUNDRY_WORLD) && fs.existsSync(manifest) && !needs('license') && !needs('auth');
fs.appendFileSync('events', 'foundry:' + process.pid + '\\n');
fs.writeFileSync('foundry-args', JSON.stringify(process.argv.slice(2)));
const server = http.createServer(async (req, res) => {
  if (req.url === '/api/status' && fs.existsSync('broken-status')) { res.writeHead(500); return res.end(); }
  if (req.url === '/api/status') return res.end(JSON.stringify({active, world: 'example-world', system: 'example-system'}));
  if (req.url === '/') { res.writeHead(302, {Location: needs('license') ? '/license' : active ? '/join' : '/setup'}); return res.end(); }
  if (req.method === 'POST' && req.headers.origin !== 'http://' + req.headers.host) {
    res.writeHead(400); return res.end(JSON.stringify({error: 'The request could not be processed.'}));
  }
  if (req.method === 'POST' && needs('auth')) { res.writeHead(403); return res.end('{}'); }
  let body = ''; for await (const chunk of req) body += chunk;
  const data = JSON.parse(body);
  fs.appendFileSync('events', data.action + '\\n');
  if (data.action === 'createWorld') {
    fs.writeFileSync('create-request', JSON.stringify({url: req.url, launch: data.launch ?? null}));
    if (fs.existsSync(manifest)) { res.statusCode = 400; return res.end('{}'); }
    fs.mkdirSync(path.dirname(manifest), {recursive: true});
    fs.writeFileSync(manifest, JSON.stringify({id: data.id, system: data.system, sentinel: 'preserved'}));
  }
  if (data.action === 'launchWorld') active = true;
  if (data.action === 'worldShutdown') active = false;
  res.end('{}');
});
server.listen(Number(process.env.FOUNDRY_PORT), '127.0.0.1');
`);
  await command(join(root, 'bin', 'chromium'), `
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync('events', 'chromium:' + process.pid + '\\n');
fs.writeFileSync('browser-args', JSON.stringify(args));
const port = Number(args.find(a => a.startsWith('--remote-debugging-port=')).split('=')[1]);
const url = args.at(-1);
const server = http.createServer((req,res) => {
  const tab = {type:'page', url, webSocketDebuggerUrl:'ws://127.0.0.1:' + port + '/page'};
  res.end(JSON.stringify(req.url === '/json/list' ? [tab] : tab));
});
const sockets = new Set();
let timestamp = 1;
function frame(value) {
  const body = Buffer.from(value);
  if (body.length < 126) return Buffer.concat([Buffer.from([129, body.length]), body]);
  if (body.length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 129; header[1] = 126; header.writeUInt16BE(body.length, 2);
    return Buffer.concat([header, body]);
  }
  const header = Buffer.alloc(10);
  header[0] = 129; header[1] = 127; header.writeBigUInt64BE(BigInt(body.length), 2);
  return Buffer.concat([header, body]);
}
function sendError(socket, text, at) {
  socket.write(frame(JSON.stringify({method:'Runtime.consoleAPICalled', params:{type:'error', timestamp:at, args:[{type:'string', value:text}]}})));
}
function broadcast(text) {
  for (const socket of sockets) if (socket.follower) sendError(socket, text, ++timestamp);
}
function takeError(file) {
  if (!fs.existsSync(file)) return undefined;
  const text = fs.readFileSync(file, 'utf8').trim();
  fs.unlinkSync(file);
  return text;
}
async function handle(message, socket) {
  if (message.method === 'Runtime.enable') {
    socket.follower = true;
    const text = takeError('startup-error') ?? (fs.existsSync('no-startup-error') ? null : 'x');
    if (text !== null) sendError(socket, text, 1);
    if (fs.existsSync('drop-on-enable')) {
      fs.unlinkSync('drop-on-enable');
      socket.end();
    }
    return;
  }
  if (message.method === 'Log.enable') return;
  if (socket.follower && message.method === 'Runtime.evaluate') {
    const text = takeError('barrier-error');
    if (text !== undefined) {
      setTimeout(() => {
        if (socket.destroyed) return;
        sendError(socket, text, ++timestamp);
        socket.write(frame(JSON.stringify({id: message.id, result: {}})));
      }, 600);
      return;
    }
    socket.write(frame(JSON.stringify({id: message.id, result: {}})));
    return;
  }
  fs.appendFileSync('events', 'cdp ' + (message.params.expression?.includes('webgl2') ? 'webgl' : message.method) + '\\n');
  if (message.method === 'Page.navigate' && message.params.url?.endsWith('/join')) {
    const text = takeError('join-error');
    if (text !== undefined) broadcast(text);
  }
  if (message.method === 'Page.reload') {
    const text = takeError('reload-error');
    if (text !== undefined) broadcast(text);
  }
  if (message.method === 'Runtime.evaluate' && message.params.expression?.includes('joinWorld')) {
    const text = takeError('ready-error');
    if (text !== undefined) broadcast(text);
  }
  let value = {state:'ready',active:true};
  if (message.params.expression?.includes('webgl2')) value = !fs.existsSync('no-webgl');
  if (message.params.expression?.includes('worldShutdown')) {
    if (fs.existsSync('refuse-shutdown')) value = {state:'login',active:true};
    else {
      await fetch(url + '/setup', {method:'POST', headers:{Origin:url}, body:JSON.stringify({action:'worldShutdown'})});
      value = {state:'sent',status:0};
    }
  }
  const body = frame(JSON.stringify({id: message.id, result:{frameId:'1', result:{value}}}));
  socket.end(body);
}
server.on('upgrade', (req,socket) => {
  const key = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + key + '\\r\\n\\r\\n');
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('error', () => {});
  let buffered = Buffer.alloc(0);
  let queue = Promise.resolve();
  socket.on('data', chunk => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 2) {
      const opcode = buffered[0] & 15;
      let length = buffered[1] & 127;
      let offset = 2;
      if (length === 126) {
        if (buffered.length < 4) return;
        length = buffered.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffered.length < 10) return;
        length = Number(buffered.readBigUInt64BE(2));
        offset = 10;
      }
      const masked = (buffered[1] & 128) !== 0;
      const start = offset + (masked ? 4 : 0);
      if (buffered.length < start + length) return;
      const mask = masked ? Buffer.from(buffered.subarray(offset, offset + 4)) : null;
      const body = Buffer.from(buffered.subarray(start, start + length));
      buffered = buffered.subarray(start + length);
      if (masked) for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      if (opcode === 8) { socket.end(); return; }
      if (opcode !== 1) continue;
      const message = JSON.parse(body.toString());
      queue = queue.then(() => handle(message, socket)).catch(() => {});
    }
  });
});
server.listen(port, '127.0.0.1');
`);
  return { root, configPath };
}

async function startFixtureSession(t, root, configPath, args) {
  const child = spawn(process.execPath, [join(root, 'tools', 'start-dev.mjs'), configPath, ...args], {
    cwd: tmpdir(),
    env: { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: '', FOUNDRY_WORLD: '',
      FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()),
      FOUNDRY_DATA_PATH: 'data', FOUNDRY_ADMIN_PASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  const deadline = Date.now() + 10000;
  while (!output.includes('World ready:') && child.exitCode === null && Date.now() < deadline) await delay(50);
  assert.match(output, /World ready:/);
  return {
    child,
    get output() { return output; },
    async stop() {
      if (child.exitCode === null) child.kill('SIGTERM');
      return exited;
    },
  };
}

test('a clean startup is recorded with automatic join and incomplete without it', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  await writeFile(join(root, 'no-startup-error'), '');
  const joined = await startFixtureSession(t, root, configPath, ['--join']);
  const statePath = join(root, '.dev', 'start-dev.json');
  assert.deepEqual((await readState(statePath)).startup, { complete: true, errors: [] });
  assert.equal(await joined.stop(), 0, joined.output);
  const unjoined = await startFixtureSession(t, root, configPath, []);
  const state = await readState(statePath);
  assert.equal(state.joined, null);
  assert.deepEqual(state.startup, { complete: false, errors: [] });
  assert.equal(await unjoined.stop(), 0, unjoined.output);
});

test('startup errors are recorded up to readiness, reload leaves them, and restart replaces or keeps them', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  const statePath = join(root, '.dev', 'start-dev.json');
  const options = { cwd: tmpdir(), env: { ...process.env, PATH: join(root, 'bin') } };
  const run = (...args) => runNode([join(root, 'tools', 'start-dev.mjs'), configPath, ...args], options);
  await writeFile(join(root, 'ready-error'), 'just before ready');
  const session = await startFixtureSession(t, root, configPath, ['--watch', '--join']);
  const initial = await readState(statePath);
  assert.deepEqual(initial.startup, { complete: true, errors: ['x', 'just before ready'] });
  const status = await run('status');
  assert.equal(status.code, 0, status.stderr);
  assert.deepEqual(JSON.parse(status.stdout).startup, initial.startup);
  // Errors during reload stay in the log and do not change the record.
  await writeFile(join(root, 'reload-error'), 'reload error');
  const reloaded = await run('reload');
  assert.equal(reloaded.code, 0, reloaded.stderr);
  const deadline = Date.now() + 5000;
  while (!session.output.includes('[browser] reload error') && Date.now() < deadline) await delay(50);
  assert.match(session.output, /\[browser\] reload error/);
  assert.deepEqual((await readState(statePath)).startup, initial.startup);
  // A successful restart starts a new window and replaces the record.
  await writeFile(join(root, 'join-error'), 'restart error');
  const restarted = await run('restart-world');
  assert.equal(restarted.code, 0, restarted.stderr);
  const afterRestart = await readState(statePath);
  assert.equal(afterRestart.ready, true);
  assert.deepEqual(afterRestart.startup, { complete: true, errors: ['restart error'] });
  // A refused restart leaves the previous record unchanged.
  await writeFile(join(root, 'refuse-shutdown'), '');
  await writeFile(join(root, 'join-error'), 'refused error');
  const refused = await run('restart-world');
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Only a GM can restart the world/);
  const afterRefusal = await readState(statePath);
  assert.equal(afterRefusal.ready, true);
  assert.equal(afterRefusal.joined, 'Gamemaster');
  assert.deepEqual(afterRefusal.startup, { complete: true, errors: ['restart error'] });
  await rm(join(root, 'refuse-shutdown'));
  assert.equal(await session.stop(), 0, session.output);
});

test('a startup error delivered after readiness is still included', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  await writeFile(join(root, 'no-startup-error'), '');
  await writeFile(join(root, 'barrier-error'), 'delayed error');
  const session = await startFixtureSession(t, root, configPath, ['--join']);
  assert.deepEqual((await readState(join(root, '.dev', 'start-dev.json'))).startup, { complete: true, errors: ['delayed error'] });
  assert.equal(await session.stop(), 0, session.output);
});

test('a lost browser connection during startup makes the record incomplete', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  await writeFile(join(root, 'drop-on-enable'), '');
  const session = await startFixtureSession(t, root, configPath, ['--join']);
  const { startup } = await readState(join(root, '.dev', 'start-dev.json'));
  assert.equal(startup.complete, false);
  assert.ok(startup.errors.includes('x'), JSON.stringify(startup));
  assert.equal(await session.stop(), 0, session.output);
});

test('a new session replaces the startup record', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  const statePath = join(root, '.dev', 'start-dev.json');
  await writeFile(join(root, 'startup-error'), 'first session');
  const first = await startFixtureSession(t, root, configPath, ['--join']);
  assert.deepEqual((await readState(statePath)).startup, { complete: true, errors: ['first session'] });
  assert.equal(await first.stop(), 0, first.output);
  await writeFile(join(root, 'startup-error'), 'second session');
  const second = await startFixtureSession(t, root, configPath, ['--join']);
  assert.deepEqual((await readState(statePath)).startup, { complete: true, errors: ['second session'] });
  assert.equal(await second.stop(), 0, second.output);
});

for (const [packageType, foundryVersion] of [['system', '14.368'], ['module', '14.368'], ['system', '13.351'], ['module', '13.351']]) test(`Foundry ${foundryVersion}: a session of a ${packageType} builds, creates/reuses a world, watches, and cleans up`, { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, packageType, foundryVersion);
  for (let run = 0; run < 2; run++) {
    const child = spawn(process.execPath, [join(root, 'tools', 'start-dev.mjs'), configPath, ...(run === 0 ? ['--watch', '--join', '--headless'] : [])], {
      cwd: tmpdir(),
      env: { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: '', FOUNDRY_WORLD: '',
        FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()),
        FOUNDRY_DATA_PATH: 'data', FOUNDRY_ADMIN_PASSWORD: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
    const deadline = Date.now() + 10000;
    while (!output.includes('World ready:') && child.exitCode === null && Date.now() < deadline) await delay(50);
    assert.match(output, /World ready:/);
    assert.equal(/joined as Gamemaster/.test(output), run === 0, output);
    const browserArgs = JSON.parse(await readFile(join(root, 'browser-args'), 'utf8'));
    for (const name of ['--headless=new', '--window-size=1400,900']) assert.equal(browserArgs.includes(name), run === 0);
    const statusOptions = { cwd: tmpdir(), env: { ...process.env, PATH: join(root, 'bin') } };
    const status = await runNode([join(root, 'tools', 'start-dev.mjs'), configPath, 'status'], statusOptions);
    assert.equal(status.code, 0, status.stderr);
    const state = JSON.parse(status.stdout);
    assert.equal(state.pid, child.pid);
    assert.equal(state.ready, true);
    assert.equal(state.world, 'example-world');
    assert.equal(state.watch, run === 0);
    assert.equal(state.joined, run === 0 ? 'Gamemaster' : null);
    assert.deepEqual(state.startup, { complete: run === 0, errors: ['x'] });
    // Under --watch, the watcher's first build may still be running.
    assert.ok(state.build.ok === true || (run === 0 && state.build.ok === null), JSON.stringify(state.build));
    assert.match(state.base, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(typeof state.debugPort, 'number');
    if (run === 0) {
      while (!(await readFile(join(root, 'events'), 'utf8')).includes('watch --custom') && Date.now() < deadline) await delay(20);
      // A second session sharing the browser profile is refused before it builds.
      const second = await runNode([join(root, 'tools', 'start-dev.mjs'), configPath], { cwd: tmpdir(),
        env: { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: '', FOUNDRY_WORLD: '', FOUNDRY_DATA_PATH: 'data',
          FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()) } });
      assert.equal(second.code, 1);
      assert.match(second.stderr, new RegExp(`already running \\(pid ${child.pid}\\)`));
      // A reload straight after an edit waits for the rebuild it triggers.
      const reloadArgs = [join(root, 'tools', 'start-dev.mjs'), configPath, 'reload'];
      await writeFile(join(root, 'edit'), 'first');
      const reloaded = await runNode(reloadArgs, statusOptions);
      assert.equal(reloaded.code, 0, reloaded.stderr);
      assert.match(reloaded.stdout, /Reloaded http:\/\/127\.0\.0\.1:\d+ after the build finished/);
      const afterReload = await readFile(join(root, 'events'), 'utf8');
      assert.ok(afterReload.indexOf('built first') >= 0, afterReload);
      assert.ok(afterReload.indexOf('built first') < afterReload.indexOf('cdp Page.reload'), afterReload);
      const built = await readState(join(root, '.dev', 'start-dev.json'));
      assert.equal(built.build.ok, true);
      assert.ok(Date.parse(built.build.at) >= Date.parse(built.build.started));
      assert.deepEqual(built.startup, { complete: true, errors: ['x'] });
      // A failed rebuild is reported, and the tab is not reloaded. The edit comes
      // after the default wait, as if the watcher were slow, so this needs watchReady.wait.
      const slowConfig = join(root, 'slow-config.json');
      await writeFile(slowConfig, JSON.stringify({ ...JSON.parse(await readFile(configPath, 'utf8')), watchReady: { wait: 4000 } }));
      const failing = runNode([reloadArgs[0], slowConfig, 'reload'], statusOptions);
      await delay(2000);
      await writeFile(join(root, 'edit'), 'broken');
      const failedReload = await failing;
      assert.equal(failedReload.code, 1);
      assert.match(failedReload.stderr, /Build failed; not reloading\.\nBuild failed with 1 error:\n\n\[PARSE_ERROR\] Unexpected token\s*$/);
      const events = await readFile(join(root, 'events'), 'utf8');
      assert.equal(events.split('cdp Page.reload').length - 1, 1);
      assert.match(output, /\[PARSE_ERROR\]/);
      assert.equal((await readState(join(root, '.dev', 'start-dev.json'))).build.ok, false);
      // A restart whose build fails leaves the world in Setup; the next one relaunches it.
      const restartArgs = [join(root, 'tools', 'start-dev.mjs'), configPath, 'restart-world'];
      const sessionState = () => readState(join(root, '.dev', 'start-dev.json'));
      const beforeRestart = await sessionState();
      // A restart that fails before it touches the world leaves the session ready.
      await writeFile(join(root, 'broken-status'), '');
      const refused = await runNode(restartArgs, statusOptions);
      await rm(join(root, 'broken-status'));
      assert.equal(refused.code, 1);
      assert.match(refused.stderr, /Foundry status endpoint failed/);
      const untouched = await sessionState();
      assert.equal(untouched.ready, true);
      assert.equal(untouched.joined, 'Gamemaster');
      assert.deepEqual(untouched.startup, beforeRestart.startup);
      await writeFile(join(root, 'broken-pack'), '');
      const brokenRestart = await runNode(restartArgs, statusOptions);
      assert.equal(brokenRestart.code, 1);
      assert.match(brokenRestart.stderr, /Build failed; the world stays in Setup\..*\nInvalid pack/);
      const broken = await sessionState();
      assert.equal(broken.ready, false);
      assert.equal(broken.startup, null);
      assert.equal(broken.build.ok, false);
      assert.equal(broken.build.error, 'Invalid pack');
      assert.equal(broken.groups.length, 2);
      await rm(join(root, 'broken-pack'));
      await writeFile(join(root, 'edit'), 'fixed');
      const restart = await runNode(restartArgs, statusOptions);
      assert.equal(restart.code, 0, restart.stderr);
      assert.match(restart.stdout, /World restarted: .*joined as Gamemaster/);
      const after = await sessionState();
      assert.equal(after.pid, child.pid);
      assert.equal(after.ready, true);
      assert.equal(after.joined, 'Gamemaster');
      assert.deepEqual(after.startup, { complete: true, errors: [] });
      assert.ok(Date.parse(after.build.started) > Date.parse(broken.build.at));
      // The server and the browser keep running; only the watcher is new.
      assert.deepEqual(after.groups.slice(0, 2), beforeRestart.groups.slice(0, 2));
      assert.equal(after.groups.length, 3);
      assert.notEqual(after.groups[2], beforeRestart.groups[2]);
      const actions = (await readFile(join(root, 'events'), 'utf8')).split('\n');
      assert.deepEqual(actions.slice(actions.indexOf('worldShutdown')).filter(line => /^(worldShutdown|compile|launchWorld)/.test(line)),
        ['worldShutdown', 'compile --custom', 'compile --custom', 'launchWorld']);
      // Stopping the session during a restart's build is not reported as a failed build.
      await writeFile(join(root, 'slow-build'), '');
      const interrupted = runNode(restartArgs, statusOptions);
      const slowDeadline = Date.now() + 10000;
      while (!(await readFile(join(root, 'events'), 'utf8')).includes('slow build') && Date.now() < slowDeadline) await delay(20);
      child.kill('SIGTERM');
      const { code, stderr } = await interrupted;
      await rm(join(root, 'slow-build'));
      assert.equal(code, 1);
      assert.match(stderr, /start-dev was stopped during the restart/);
      assert.doesNotMatch(output + stderr, /Build failed; the world stays in Setup.*\n(?!Invalid pack)/);
    } else {
      const unwatched = await runNode([join(root, 'tools', 'start-dev.mjs'), configPath, 'reload'], statusOptions);
      assert.equal(unwatched.code, 1);
      assert.match(unwatched.stderr, /without --watch/);
    }
    if (!child.killed) child.kill('SIGTERM');
    assert.equal(await exited, 0, output);
    assert.match(output, /^\[browser\] x$/m);
    assert.equal(await readState(join(root, '.dev', 'start-dev.json')), undefined);
    const stopped = await runNode([join(root, 'tools', 'start-dev.mjs'), configPath, 'status'], statusOptions);
    assert.equal(stopped.code, 2);
    assert.match(stopped.stderr, /not running/);
  }
  // After a SIGKILL the next session stops the leftover server and browser,
  // which still hold the ports, and then starts normally.
  const ports = { FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()) };
  const sessionEnv = { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: '', FOUNDRY_WORLD: '', FOUNDRY_DATA_PATH: 'data', ...ports };
  async function startSession() {
    const child = spawn(process.execPath, [join(root, 'tools', 'start-dev.mjs'), configPath], { cwd: tmpdir(), env: sessionEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
    const session = { child, output: '', exited: new Promise(resolve => child.once('exit', (code, signal) => resolve(code ?? signal))) };
    child.stdout.on('data', data => { session.output += data; });
    child.stderr.on('data', data => { session.output += data; });
    const deadline = Date.now() + 10000;
    while (!session.output.includes('World ready:') && child.exitCode === null && Date.now() < deadline) await delay(50);
    assert.match(session.output, /World ready:/);
    return session;
  }
  const killed = await startSession();
  const leftover = (await readState(join(root, '.dev', 'start-dev.json'))).groups;
  // The finished build is no longer recorded: only the server and the browser.
  assert.equal(leftover.length, 2);
  t.after(() => { for (const pid of leftover) try { process.kill(-pid, 'SIGKILL'); } catch { /* Already stopped. */ } });
  killed.child.kill('SIGKILL');
  assert.equal(await killed.exited, 'SIGKILL');
  const restarted = await startSession();
  assert.match(restarted.output, new RegExp(`Stopped 2 process group\\(s\\) left by start-dev \\(pid ${killed.child.pid}\\)`));
  restarted.child.kill('SIGTERM');
  assert.equal(await restarted.exited, 0, restarted.output);
  assert.ok(JSON.parse(await readFile(join(root, 'foundry-args'), 'utf8')).includes('--noipdiscovery'));
  // A browser startup failure must also shut down the already-started server.
  const brokenBrowser = join(root, 'bin', 'broken-chromium');
  await command(brokenBrowser, 'process.exit(2);');
  const failed = spawn(process.execPath, [join(root, 'tools', 'start-dev.mjs'), configPath], {
    cwd: tmpdir(),
    env: { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: brokenBrowser,
      FOUNDRY_WORLD: '', FOUNDRY_DATA_PATH: 'data',
      FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (failed.exitCode === null) failed.kill('SIGTERM'); });
  let failureOutput = '';
  failed.stdout.resume();
  failed.stderr.on('data', data => { failureOutput += data; });
  assert.equal(await new Promise(resolve => failed.once('exit', resolve)), 1);
  assert.match(failureOutput, /broken-chromium exited/);
  // Headless sessions fail where a visible one would wait for the user.
  for (const [need, message] of [['license', /license.*without headless mode/], ['auth', /Set FOUNDRY_ADMIN_PASSWORD, or run start-dev without headless mode/]]) {
    await writeFile(join(root, `needs-${need}`), '');
    const refused = await runNode([join(root, 'tools', 'start-dev.mjs'), configPath, '--join'], { cwd: tmpdir(), timeout: 10000,
      env: { ...sessionEnv, CHROMIUM_HEADLESS: '1', FOUNDRY_ADMIN_PASSWORD: '' } });
    await rm(join(root, `needs-${need}`));
    assert.equal(refused.code, 1, refused.stderr);
    assert.match(refused.stderr, message);
    assert.ok(JSON.parse(await readFile(join(root, 'browser-args'), 'utf8')).includes('--headless=new'));
  }
  const events = await readFile(join(root, 'events'), 'utf8');
  assert.equal(events.split('createWorld').length - 1, 1);
  assert.equal(events.split('launchWorld').length - 1, 2);
  // One Page.navigate per run, one module evaluation per run, one join
  // evaluation, and one reload: marker, Page.reload, page and game checks. The
  // restarts add the shutdown, two Page.navigate, a join and a module evaluation,
  // and the interrupted one a shutdown and a Page.navigate.
  // WebGL checks are repeated on failure, so they are not counted.
  const calls = events.split('\n').filter(line => line.startsWith('cdp ') && line !== 'cdp webgl');
  assert.equal(calls.length, packageType === 'module' ? 20 : 15);
  for (const match of events.matchAll(/(?:foundry|chromium):(\d+)/g)) {
    assert.throws(() => process.kill(Number(match[1]), 0), { code: 'ESRCH' });
  }
  const args = JSON.parse(await readFile(join(root, 'browser-args'), 'utf8'));
  assert.equal(args[0], '--enable-gpu');
  assert.ok(args.includes(`--user-data-dir=${join(root, '.dev', 'chromium')}`));
  assert.ok(args.some(arg => /^--start-dev-session=[0-9a-f-]{36}$/.test(arg)));
  assert.equal(await realpath(join(root, 'data', 'Data', `${packageType}s`, 'example-package')), join(root, 'output with spaces'));
  assert.match(events, /compile --custom/);
  assert.match(events, /watch --custom/);
  const manifest = JSON.parse(await readFile(join(root, 'data/Data/worlds/example-world/world.json'), 'utf8'));
  assert.equal(manifest.sentinel, 'preserved');
  assert.deepEqual(JSON.parse(await readFile(join(root, 'create-request'), 'utf8')),
    foundryVersion.startsWith('13.') ? { url: '/setup', launch: null } : { url: '/create', launch: false });
});

test('a session without WebGL fails headless before launching the world, and only warns with a window', { timeout: 30000 }, async t => {
  const { root, configPath } = await sessionFixture(t, 'system', '14.368');
  await writeFile(join(root, 'no-webgl'), '');
  const script = join(root, 'tools', 'start-dev.mjs');
  const env = { ...process.env, PATH: join(root, 'bin'), CHROMIUM_BIN: '', FOUNDRY_WORLD: '', FOUNDRY_DATA_PATH: 'data',
    FOUNDRY_PORT: String(await unusedPort()), CHROMIUM_DEBUG_PORT: String(await unusedPort()) };
  const headless = await runNode([script, configPath, '--join', '--headless'], { cwd: tmpdir(), timeout: 15000, env });
  assert.equal(headless.code, 1, headless.stderr);
  assert.match(headless.stderr, /Chromium has no WebGL.*browserArgs/);
  assert.doesNotMatch(await readFile(join(root, 'events'), 'utf8'), /createWorld|launchWorld/);
  const child = spawn(process.execPath, [script, configPath], { cwd: tmpdir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const deadline = Date.now() + 10000;
  while (!output.includes('World ready:') && child.exitCode === null && Date.now() < deadline) await delay(50);
  assert.match(output, /Warning: Chromium has no WebGL[^]*World ready:/);
  child.kill('SIGTERM');
  assert.equal(await exited, 0, output);
});

const moduleConfig = { packageId: 'example-module', worldId: 'example-world', worldSystem: 'example-system' };
const utils = {
  isNewerVersion: (a, b, { majorOnly = false } = {}) => {
    const left = a.split('.').map(Number);
    const right = b.split('.').map(Number);
    for (let i = 0; i < (majorOnly ? 1 : Math.max(left.length, right.length)); i++) {
      if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) > (right[i] ?? 0);
    }
    return false;
  },
};

function moduleGame() {
  const module = id => ({ id, active: false, version: '1.0', relationships: { systems: [], requires: [] } });
  let settings = { other: true, disabled: false };
  const writes = [];
  const game = {
    ready: true,
    user: { isGM: true, can: () => true },
    world: { id: 'example-world' },
    system: { id: 'example-system', version: '2.0' },
    modules: new Map(['example-module', 'dependency'].map(id => [id, module(id)])),
    settings: {
      get: () => settings,
      set: async (scope, key, value) => { writes.push({ scope, key, value }); settings = value; },
    },
  };
  return { game, writes };
}

test('module activation includes recursive dependencies and cycles, preserves settings, and is repeatable', async () => {
  const { game, writes } = moduleGame();
  game.modules.get('example-module').relationships.requires = [{ id: 'dependency', type: 'module', compatibility: { minimum: '1', maximum: '1.5' } }];
  game.modules.get('dependency').relationships.requires = [{ id: 'example-module', type: 'module' }];
  assert.deepEqual(await activateModule(moduleConfig, game, utils), { state: 'reload', active: false });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], { scope: 'core', key: 'moduleConfiguration', value: { other: true, disabled: false, 'example-module': true, dependency: true } });
  for (const module of game.modules.values()) module.active = true;
  assert.deepEqual(await activateModule(moduleConfig, game, utils), { state: 'ready', active: true });
  assert.equal(writes.length, 1);
});

test('module activation waits for login and refuses wrong worlds or insufficient permissions', async () => {
  const { game, writes } = moduleGame();
  assert.deepEqual(await activateModule(moduleConfig, undefined, utils), { state: 'login' });
  game.ready = false;
  assert.deepEqual(await activateModule(moduleConfig, game, utils), { state: 'login' });
  game.ready = true;
  game.user.isGM = false;
  assert.deepEqual(await activateModule(moduleConfig, game, utils), { state: 'login' });
  game.user.isGM = true;
  game.world.id = 'unrelated';
  await assert.rejects(activateModule(moduleConfig, game, utils), /unexpected world/);
  game.world.id = moduleConfig.worldId;
  game.user.can = () => false;
  await assert.rejects(activateModule(moduleConfig, game, utils), /cannot modify/);
  assert.equal(writes.length, 0);
});

for (const [name, prepare, error] of [
  ['missing project module', game => game.modules.delete('example-module'), /not installed/],
  ['missing dependency', game => { game.modules.get('example-module').relationships.requires = [{ id: 'missing', type: 'module' }]; }, /not installed/],
  ['core incompatibility', game => { game.modules.get('example-module').incompatibleWithCoreVersion = true; }, /incompatible with Foundry/],
  ['wrong system', game => { game.modules.get('example-module').relationships.systems = [{ id: 'another-system' }]; }, /does not support/],
  ['system version', game => { game.modules.get('example-module').relationships.systems = [{ id: moduleConfig.worldSystem, compatibility: { minimum: '3' } }]; }, /requires at least/],
  ['dependency version', game => { game.modules.get('example-module').relationships.requires = [{ id: 'dependency', type: 'module', compatibility: { maximum: '0.5' } }]; }, /supports at most/],
]) test(`module activation refuses ${name} before writing settings`, async () => {
  const { game, writes } = moduleGame();
  prepare(game);
  await assert.rejects(activateModule(moduleConfig, game, utils), error);
  assert.equal(writes.length, 0);
});

// Minimal CDP server which runs the actual serialized browser function.
async function cdpFixture(t, game, transientTab = false, evaluate) {
  const { createHash } = await import('node:crypto');
  const { runInNewContext } = await import('node:vm');
  const sockets = new Set();
  const methods = [];
  const requests = [];
  let evaluations = 0;
  const base = 'http://127.0.0.1:32000';
  let lists = 0;
  const server = createServer((_req, res) => res.end(JSON.stringify(transientTab && ++lists === 1 ? [] : [
    { type: 'page', url: `${base}/game`, webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/page` },
  ])));
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    let buffered = Buffer.alloc(0);
    socket.on('data', async chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (buffered.length < 6 || (buffered[0] & 15) !== 1) return;
      let length = buffered[1] & 127;
      let offset = 2;
      if (length === 126) {
        if (buffered.length < 8) return;
        length = buffered.readUInt16BE(2);
        offset = 4;
      }
      if (buffered.length < offset + 4 + length) return;
      const mask = buffered.subarray(offset, offset + 4);
      const body = Buffer.from(buffered.subarray(offset + 4, offset + 4 + length));
      buffered = buffered.subarray(offset + 4 + length);
      if (buffered.length) setImmediate(() => socket.emit('data', Buffer.alloc(0)));
      for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      const request = JSON.parse(body);
      methods.push(request.method);
      requests.push(request);
      let result = {};
      if (request.method === 'Page.reload' && game) {
        for (const module of game.modules.values()) module.active = game.settings.get()[module.id] === true;
      }
      if (request.method === 'Runtime.evaluate' && evaluate) {
        result = await evaluate(request.params.expression, ++evaluations);
        if (result.error) {
          const response = Buffer.from(JSON.stringify({ id: request.id, error: result.error }));
          return socket.write(Buffer.concat([Buffer.from([129, response.length]), response]));
        }
      } else if (request.method === 'Runtime.evaluate') {
        evaluations++;
        try {
          const value = await runInNewContext(request.params.expression, { game: evaluations === 1 ? undefined : game, foundry: { utils } });
          result = { result: { value } };
        } catch (error) {
          result = { exceptionDetails: { exception: { description: error.message } } };
        }
      }
      const response = Buffer.from(JSON.stringify({ id: request.id, result }));
      const header = Buffer.alloc(response.length < 126 ? 2 : 4);
      header[0] = 129;
      header[1] = response.length < 126 ? response.length : 126;
      if (response.length >= 126) header.writeUInt16BE(response.length, 2);
      socket.write(Buffer.concat([header, response]));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  return { debugPort: server.address().port, base, methods, requests, sockets };
}

async function boundedWait(check) {
  for (let i = 0; i < 20; i++) {
    if (await check()) return;
    await delay(10);
  }
  throw new Error('Timed out waiting for GM login and module activation.');
}

test('CDP module startup waits for GM, saves configuration, reloads, and verifies activation', async t => {
  const { game, writes } = moduleGame();
  const { debugPort, base, methods } = await cdpFixture(t, game, true);
  await enableBrowserModule(debugPort, base, moduleConfig, boundedWait);
  assert.equal(writes.length, 1);
  assert.equal(methods.filter(method => method === 'Page.reload').length, 1);
  assert.equal(game.modules.get('example-module').active, true);
});

test('CDP module startup reports browser errors without writing settings', async t => {
  const { game, writes } = moduleGame();
  game.modules.delete('example-module');
  const { debugPort, base } = await cdpFixture(t, game);
  await assert.rejects(enableBrowserModule(debugPort, base, moduleConfig, boundedWait), /not installed/);
  assert.equal(writes.length, 0);
});

test('CDP module startup times out while waiting for GM login', async t => {
  const { game, writes } = moduleGame();
  game.user.isGM = false;
  const { debugPort, base } = await cdpFixture(t, game);
  await assert.rejects(enableBrowserModule(debugPort, base, moduleConfig, boundedWait), /Timed out/);
  assert.equal(writes.length, 0);
});

test('CDP module startup reuses active modules without a setting write or reload', async t => {
  const { game, writes } = moduleGame();
  await game.settings.set('core', 'moduleConfiguration', { other: true, 'example-module': true });
  writes.length = 0;
  game.modules.get('example-module').active = true;
  const { debugPort, base, methods } = await cdpFixture(t, game);
  await enableBrowserModule(debugPort, base, moduleConfig, boundedWait);
  assert.equal(writes.length, 0);
  assert.equal(methods.includes('Page.reload'), false);
});

test('CDP module startup refuses a settings write that does not persist', async t => {
  const { game } = moduleGame();
  game.settings.set = async () => {};
  const { debugPort, base } = await cdpFixture(t, game);
  await assert.rejects(enableBrowserModule(debugPort, base, moduleConfig, boundedWait), /did not persist/);
});

function joinPage(names, pathname = '/join') {
  const clicks = [];
  const select = {
    value: '',
    options: names.map((name, index) => ({ value: `id-${index}`, textContent: ` ${name} `, disabled: name.startsWith('active:') })),
  };
  const button = { click: () => clicks.push(select.value) };
  const page = {
    location: { pathname },
    document: { querySelector: selector => selector.includes('select') ? select : button },
  };
  return { page, clicks };
}

test('join selects the configured user once and recognizes the joined game', () => {
  const { page, clicks } = joinPage(['Player', 'Gamemaster']);
  assert.deepEqual(joinWorld('Gamemaster', page, { ready: false }), { state: 'joining' });
  assert.deepEqual(clicks, ['id-1']);
  assert.deepEqual(joinWorld('Gamemaster', page, undefined), { state: 'loading' });
  assert.deepEqual(clicks, ['id-1']);
  assert.deepEqual(joinWorld('Gamemaster', joinPage([], '/game').page, { ready: true, user: { name: 'Gamemaster' } }), { state: 'ready' });
  assert.throws(() => joinWorld('Gamemaster', page, { ready: true, user: { name: 'Player' } }), /Logged in as Player/);
});

test('join waits for the join form and connected users, and refuses unknown users', () => {
  assert.deepEqual(joinWorld('Gamemaster', joinPage(['Gamemaster'], '/setup').page, undefined), { state: 'loading' });
  const empty = joinPage([]);
  empty.page.document.querySelector = () => null;
  assert.deepEqual(joinWorld('Gamemaster', empty.page, undefined), { state: 'loading' });
  const busy = joinPage(['active:Gamemaster']);
  assert.deepEqual(joinWorld('active:Gamemaster', busy.page, undefined), { state: 'loading' });
  assert.deepEqual(busy.clicks, []);
  assert.throws(() => joinWorld('Gamemaster', joinPage(['Player']).page, undefined), /User not found/);
});

test('CDP join submits the join form, retries a destroyed context, and waits for game.ready', async t => {
  const { runInNewContext } = await import('node:vm');
  const { page, clicks } = joinPage(['Gamemaster']);
  const games = [undefined, undefined, { ready: false }, { ready: true, user: { name: 'Gamemaster' } }];
  const { debugPort, base } = await cdpFixture(t, undefined, false, async (expression, evaluation) => {
    // The form submission navigates and destroys the execution context.
    if (evaluation === 2) return { error: { message: 'Execution context was destroyed.' } };
    if (evaluation >= 3) page.location.pathname = '/game';
    const value = runInNewContext(expression, { window: page, game: games[evaluation - 1] });
    return { result: { value } };
  });
  let checks = 0;
  await joinBrowserWorld(debugPort, base, 'Gamemaster', async check => {
    while (!(await check())) if (++checks > 10) throw new Error('Timed out');
  });
  assert.deepEqual(clicks, ['id-0']);
  assert.equal(checks, 3);
});

test('CDP join reports a wrong logged-in user', async t => {
  const { runInNewContext } = await import('node:vm');
  const { debugPort, base } = await cdpFixture(t, undefined, false, async expression => {
    try {
      return { result: { value: runInNewContext(expression, { window: joinPage([], '/game').page, game: { ready: true, user: { name: 'Player' } } }) } };
    } catch (error) {
      return { exceptionDetails: { exception: { description: error.message } } };
    }
  });
  await assert.rejects(joinBrowserWorld(debugPort, base, 'Gamemaster', boundedWait), /Logged in as Player/);
});

test('state file sits next to the browser profile and is replaced atomically', async t => {
  const root = await temporary(t);
  const file = stateFile(root, '.dev/chromium');
  assert.equal(file, join(root, '.dev', 'start-dev.json'));
  assert.equal(await readState(file), undefined);
  await writeState(file, { pid: process.pid, ready: false });
  await writeState(file, { pid: process.pid, ready: true });
  assert.deepEqual(await readState(file), { pid: process.pid, ready: true });
  assert.deepEqual(await readdir(dirname(file)), ['start-dev.json']);
});

test('status exits 0 only when the recorded process runs and is ready, and reports stale files', async t => {
  const root = await temporary(t);
  const file = stateFile(root, '.dev/chromium');
  const logged = [];
  t.mock.method(console, 'log', message => logged.push(message));
  t.mock.method(console, 'error', message => logged.push(message));
  assert.equal(await reportStatus(file), 2);
  assert.match(logged.at(-1), /not running/);
  await writeState(file, { pid: process.pid, ready: false });
  assert.equal(await reportStatus(file), 1);
  await writeState(file, { pid: process.pid, ready: true });
  assert.equal(await reportStatus(file), 0);
  assert.equal(JSON.parse(logged.at(-1)).pid, process.pid);
  const killed = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  await new Promise(resolve => killed.once('spawn', resolve));
  killed.kill('SIGKILL');
  await new Promise(resolve => killed.once('exit', resolve));
  await writeState(file, { pid: killed.pid, ready: true });
  assert.equal(await reportStatus(file), 2);
  assert.match(logged.at(-1), new RegExp(`Stale state file: process ${killed.pid}`));
});

test('cleanup refuses a live launcher and stops only its marked groups after interruption', async t => {
  const root = await temporary(t);
  const git = join(root, 'git');
  await command(git, 'console.log(' + JSON.stringify(root) + ')');
  const config = { git, browserProfile: '.dev/chromium' };
  const file = stateFile(root, config.browserProfile);
  const cleanup = () => main(config, ['cleanup']);
  await assert.rejects(main(config, ['cleanup', '--watch']), /Unknown argument/);
  await cleanup(); // No state yet.
  const idle = 'setInterval(() => {}, 1000)';
  function group(env, args = []) {
    const child = spawn(process.execPath, ['-e', idle, '--', ...args], { detached: true, stdio: 'ignore', env });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already stopped. */ } });
    return new Promise(resolve => child.once('spawn', () => resolve(child)));
  }
  const owned = await group({ ...process.env, [SESSION_VARIABLE]: 'stale-session' });
  // Like Chromium, which wipes its environment: the token is only in its arguments.
  const browser = await group({}, [`${SESSION_SWITCH}=stale-session`]);
  const foreign = await group({ ...process.env, [SESSION_VARIABLE]: 'other-session' }, [`${SESSION_SWITCH}=other-session`]);
  const unmarked = await group({ ...process.env });
  const exited = child => new Promise(resolve => child.once('exit', (code, signal) => resolve(signal)));
  const ownedExit = exited(owned);
  const browserExit = exited(browser);
  const launcher = await group({ ...process.env });
  const state = { pid: launcher.pid, session: 'stale-session', groups: [owned.pid, browser.pid, foreign.pid, unmarked.pid, 'x', 1] };
  await writeState(file, state);
  await assert.rejects(cleanup(), /already running/);
  assert.doesNotThrow(() => process.kill(owned.pid, 0));
  const launcherExit = exited(launcher);
  launcher.kill('SIGKILL');
  await launcherExit;
  await cleanup();
  await cleanup(); // Safe to retry.
  assert.equal(await ownedExit, 'SIGTERM');
  assert.equal(await browserExit, 'SIGTERM');
  assert.doesNotThrow(() => process.kill(foreign.pid, 0));
  assert.doesNotThrow(() => process.kill(unmarked.pid, 0));
  assert.deepEqual(await stopStaleSession({ pid: 1, groups: [foreign.pid] }), []);
  assert.deepEqual(await stopStaleSession(undefined), []);
});

test('WebGL needs either context and survives a throwing canvas', () => {
  const page = getContext => ({ document: { createElement: () => ({ getContext }) } });
  assert.equal(webglAvailable(page(name => name === 'webgl' ? {} : null)), true);
  assert.equal(webglAvailable(page(() => null)), false);
  assert.equal(webglAvailable(page(() => { throw new Error('lost'); })), false);
});

test('CDP WebGL check retries navigation and a refusal within the grace period', async t => {
  const waitFor = async check => { while (!await check()) await delay(5); };
  const answers = [{ error: { message: 'Execution context was destroyed.' } }, { result: { value: false } }, { result: { value: true } }];
  const recovering = await cdpFixture(t, undefined, true, async (_expression, evaluation) => answers[evaluation - 1]);
  assert.equal(await browserWebGL(recovering.debugPort, recovering.base, waitFor), true);
  const missing = await cdpFixture(t, undefined, false, async () => ({ result: { value: false } }));
  assert.equal(await browserWebGL(missing.debugPort, missing.base, waitFor, 30), false);
});

test('status rejects extra arguments', async () => {
  await assert.rejects(main({}, ['status', '--watch']), /Unknown argument/);
});

test('start-dev rejects an empty --join user before starting processes', async () => {
  await assert.rejects(main({ foundryVersion: '14.368' }, ['--join=']), /requires a user name/);
});

test('headless module sessions require a user to join as', async () => {
  await assert.rejects(main({ foundryVersion: '14.368', packageType: 'module' }, ['--headless']), /needs --join or autoJoin/);
});

test('automatic setup rejects unsupported Foundry generations before starting processes', async () => {
  for (const foundryVersion of ['12.343', '15.1']) {
    await assert.rejects(main({ foundryVersion }, []), /supports Foundry 13 and 14/);
  }
});

test('world creation uses the generation-specific setup route', () => {
  assert.deepEqual(createWorldRequest(13, 'w', 'W', 's'), ['/setup', { action: 'createWorld', id: 'w', title: 'W', system: 's' }]);
  assert.deepEqual(createWorldRequest(14, 'w', 'W', 's'), ['/create', { action: 'createWorld', id: 'w', title: 'W', system: 's', launch: false }]);
});

test('watch patterns default to Vite and reject invalid overrides', () => {
  const vite = watchPatterns(undefined);
  assert.ok(vite.start.test('build started...'));
  assert.ok(vite.ok.test('built in 12ms.'));
  assert.ok(vite.error.test('Build failed with 1 error:'));
  assert.ok(vite.error.test('error during build:'));
  const custom = watchPatterns({ ok: '^done$' });
  assert.ok(custom.ok.test('done'));
  assert.ok(custom.start.test('build started...'));
  assert.throws(() => watchPatterns({ error: '(' }), /Invalid watchReady\.error pattern/);
});

test('output lines are split across chunks and stripped of colours and progress', () => {
  const lines = [];
  const splitter = lineSplitter(line => lines.push(line));
  splitter.write('first\nsec');
  splitter.write('ond\nthird');
  splitter.end();
  assert.deepEqual(lines, ['first', 'second', 'third']);
  assert.equal(plainText('\x1b[2K\rtransforming...\x1b[32m✓\x1b[39m 2 modules'), 'transforming...✓ 2 modules');
});

test('build tracker publishes running, finished and failed builds with the whole error', async () => {
  const published = [];
  let tick = 0;
  const tracker = buildTracker(watchPatterns(), build => published.push(build), { quiet: 20, now: () => `t${++tick}` });
  tracker.line('watching for file changes...');
  tracker.line('\x1b[36mbuild started...\x1b[39m');
  tracker.line('built in 5ms.');
  assert.deepEqual(published, [{ started: 't1', at: null, ok: null }, { started: 't1', at: 't2', ok: true }]);
  tracker.line('build started...');
  tracker.line('Build failed with 1 error:');
  tracker.line('');
  tracker.line('\x1b[31m[PARSE_ERROR] \x1b[0mUnexpected token');
  assert.equal(published.length, 3);
  await delay(60);
  assert.deepEqual(published.at(-1), { started: 't3', at: 't4', ok: false, error: 'Build failed with 1 error:\n\n[PARSE_ERROR] Unexpected token' });
  // The next build publishes a pending failure at once.
  tracker.line('build started...');
  tracker.line('error during build:');
  tracker.line('build started...');
  assert.deepEqual(published.slice(-3).map(build => build.ok), [null, false, null]);
  assert.equal(published.at(-2).error, 'error during build:');
  tracker.close();
});

test('build errors leave out stack frames, which do not count towards their length', async () => {
  for (const frame of [
    '    at Object.wrapException (/project/node_modules/sass/sass.dart.js:2310:47)',
    '    at /project/node_modules/sass/sass.dart.js:91604:23',
    '    at async file:///project/node_modules/vite/dist/node/cli.js:12:3',
    '    at new Promise (<anonymous>)',
    '    at async Promise.all (index 0)',
    '    at aggregate (/project/tool.js:1:2) {',
  ]) assert.ok(stackFrame(frame), frame);
  for (const line of ['  src/styles/_chat.scss 83:13  @use', 'at line 3:4', '   at least one selector is required', '83 │ .x { color: $nope; }']) {
    assert.ok(!stackFrame(line), line);
  }
  let build;
  const tracker = buildTracker(watchPatterns(), value => { build = value; }, { quiet: 20 });
  tracker.line('Build failed with 1 error:');
  for (let i = 0; i < 50; i++) tracker.line(`\x1b[90m    at visit (/project/sass.dart.js:${i}:1)\x1b[39m`);
  tracker.line('  src/styles/main.scss 5:1  root stylesheet');
  tracker.close();
  assert.equal(build.error, 'Build failed with 1 error:\n  src/styles/main.scss 5:1  root stylesheet');
});

test('build wait covers a build started just after the call and one already running', async t => {
  const root = await temporary(t);
  const file = stateFile(root, '.dev/chromium');
  const options = { settle: 150, timeout: 2000, interval: 10 };
  const since = Date.now();
  await writeState(file, { pid: process.pid, build: { started: 'old', at: 'old', ok: true } });
  setTimeout(() => writeState(file, { pid: process.pid, build: { started: 'new', at: null, ok: null } }), 50);
  setTimeout(() => writeState(file, { pid: process.pid, build: { started: 'new', at: 'done', ok: true } }), 300);
  assert.deepEqual(await waitForBuild(() => readState(file), since, options), { started: 'new', at: 'done', ok: true });
  assert.ok(Date.now() - since >= 300);
  // With no edit, the latest build is returned once the settle time has passed.
  const quiet = Date.now();
  assert.equal((await waitForBuild(() => readState(file), quiet, options)).at, 'done');
  assert.ok(Date.now() - quiet >= 150);
  await writeState(file, { pid: process.pid, build: { started: 'stuck', at: null, ok: null } });
  await assert.rejects(waitForBuild(() => readState(file), Date.now(), { ...options, timeout: 100 }), /Timed out waiting for the watcher/);
});

test('reload refuses stopped, starting, unwatched sessions and failed builds', async t => {
  const root = await temporary(t);
  const file = stateFile(root, '.dev/chromium');
  const logged = [];
  t.mock.method(console, 'error', message => logged.push(message));
  assert.equal(await reloadSession(file), 2);
  assert.match(logged.at(-1), /not running/);
  await writeState(file, { pid: process.pid, ready: false, watch: true });
  assert.equal(await reloadSession(file), 1);
  assert.match(logged.at(-1), /still starting/);
  await writeState(file, { pid: process.pid, ready: true, watch: false });
  assert.equal(await reloadSession(file), 1);
  assert.match(logged.at(-1), /without --watch/);
  await writeState(file, { pid: process.pid, ready: true, watch: true, debugPort: 1, base: 'http://127.0.0.1:1',
    build: { started: 'a', at: 'b', ok: false, error: '[PARSE_ERROR] Unexpected token' } });
  assert.equal(await reloadSession(file, { settle: 0, interval: 10 }), 1);
  assert.equal(logged.at(-1), 'Build failed; not reloading.\n[PARSE_ERROR] Unexpected token');
});

test('CDP reload ignores the cache, waits for the new page, and for game.ready as the joined user', async t => {
  const { runInNewContext } = await import('node:vm');
  const oldPage = { document: { readyState: 'complete' }, location: { pathname: '/game' } };
  const newPage = { document: { readyState: 'loading' }, location: { pathname: '/game' } };
  const seen = [];
  let fixture;
  fixture = await cdpFixture(t, undefined, false, async expression => {
    const reloaded = fixture.methods.includes('Page.reload');
    const page = reloaded ? newPage : oldPage;
    const pageChecks = seen.filter(entry => entry === 'page').length;
    if (reloaded && pageChecks === 1) newPage.document.readyState = 'complete';
    const game = { ready: seen.includes('game:false'), user: { name: 'Gamemaster' } };
    if (reloaded) seen.push(expression.includes('readyState') ? 'page' : `game:${game.ready}`);
    return { result: { value: runInNewContext(expression, { window: page, document: page.document, game }) } };
  });
  let checks = 0;
  await reloadBrowser(fixture.debugPort, fixture.base, 'Gamemaster', async check => {
    while (!(await check())) if (++checks > 20) throw new Error('Timed out');
  });
  assert.deepEqual(fixture.methods.slice(0, 2), ['Runtime.evaluate', 'Page.reload']);
  assert.equal(oldPage.startDevReloading, true);
  assert.deepEqual(seen, ['page', 'page', 'game:false', 'game:true']);
  assert.deepEqual(fixture.requests.find(request => request.method === 'Page.reload').params, { ignoreCache: true });
});

test('world shutdown needs a GM and works for both Foundry generations', async () => {
  const sent = [];
  const send = async (...args) => { sent.push(args); return { status: 0 }; };
  for (const game of [undefined, { ready: false }, { ready: true, user: { isGM: false } }]) {
    assert.deepEqual(await shutDownWorld(game, send), { state: 'login' });
  }
  assert.deepEqual(sent, []);
  assert.deepEqual(await shutDownWorld({ ready: true, user: { isGM: true } }, send), { state: 'sent', status: 0 });
  assert.equal(sent[0][0], '/setup');
  assert.deepEqual(JSON.parse(sent[0][1].body), { action: 'worldShutdown', shutdown: true });
});

test('CDP world shutdown reports a missing GM, a refusal, and a navigation', async t => {
  const results = [
    { result: { value: { state: 'login' } } },
    { result: { value: { state: 'sent', status: 403 } } },
    { error: { message: 'Execution context was destroyed.' } },
    { result: { value: { state: 'sent', status: 0 } } },
  ];
  const { debugPort, base } = await cdpFixture(t, undefined, false, async (_expression, evaluation) => results[evaluation - 1]);
  assert.equal(await shutDownBrowserWorld(debugPort, base), false);
  await assert.rejects(shutDownBrowserWorld(debugPort, base), /HTTP 403/);
  assert.equal(await shutDownBrowserWorld(debugPort, base), true);
  assert.equal(await shutDownBrowserWorld(debugPort, base), true);
});

test('control socket answers commands, reports errors, and replaces a stale socket', async t => {
  const path = join(await temporary(t), 'start-dev.sock');
  await writeFile(path, '');
  const server = await controlServer(path, async command => {
    if (command === 'hang') return new Promise(() => {});
    if (command === 'slow') { await delay(300); throw new Error('stopped'); }
    if (command !== 'hello') throw new Error(`Unknown command: ${command}`);
    return 'done';
  });
  assert.deepEqual(await controlRequest(path, 'hello'), { ok: true, message: 'done' });
  assert.deepEqual(await controlRequest(path, 'other'), { ok: false, message: 'Unknown command: other' });
  const hanging = assert.rejects(controlRequest(path, 'hang'), /stopped before it answered/);
  // Closing lets a command in progress answer, but does not wait for ever.
  const slow = controlRequest(path, 'slow');
  await delay(50);
  await server.close(1000);
  assert.deepEqual(await slow, { ok: false, message: 'stopped' });
  await hanging;
  await assert.rejects(controlRequest(path, 'hello'), /Cannot reach/);
  await assert.rejects(controlServer(join(path, 'x'.repeat(120)), () => {}), /too long/);
});

test('open files are found by directory', { skip: process.platform !== 'linux' }, async t => {
  const root = await temporary(t);
  await mkdir(join(root, 'packs'));
  const file = await open(join(root, 'packs', 'LOCK'), 'w');
  assert.equal(await holdsFiles(process.pid, [join(root, 'missing'), join(root, 'packs')]), true);
  await file.close();
  assert.equal(await holdsFiles(process.pid, [join(root, 'packs')]), false);
});

test('restart-world refuses stopped and starting sessions and extra arguments', async t => {
  const file = stateFile(await temporary(t), '.dev/chromium');
  const logged = [];
  t.mock.method(console, 'error', message => logged.push(message));
  assert.equal(await restartSession(file), 2);
  assert.match(logged.at(-1), /not running/);
  await writeState(file, { pid: process.pid, ready: false, control: null });
  assert.equal(await restartSession(file), 1);
  assert.match(logged.at(-1), /still starting/);
  await assert.rejects(main({}, ['restart-world', '--watch']), /Unknown argument/);
});

test('browser errors are recognized and formatted', () => {
  const string = value => ({ type: 'string', value });
  const logged = (type, ...args) => browserError({ method: 'Runtime.consoleAPICalled', params: { type, args, timestamp: 1 } })?.text;
  assert.equal(logged('error', string('x')), 'x');
  assert.equal(logged('warning', string('x')), undefined);
  assert.equal(logged('log', string('x')), undefined);
  assert.equal(logged('error', string('%cFoundry%c %s 100%%'), string('color: red'), string(''), string('failed'), { type: 'number', value: 3, description: '3' }), 'Foundry failed 100% 3');
  assert.equal(logged('error', { type: 'object', subtype: 'null', value: null }, { type: 'undefined' }), 'null undefined');
  assert.equal(logged('error', { type: 'object', description: 'Object', preview: { overflow: true, properties: [{ name: 'a', value: '1' }] } },
    { type: 'object', subtype: 'array', description: 'Array(1)', preview: { subtype: 'array', properties: [{ name: '0', value: '2' }] } }), '{a: 1, …} [2]');
  assert.equal(logged('error', { type: 'object', subtype: 'error', description: 'Error: x\n    at f', preview: { properties: [] } }), 'Error: x\n    at f');
  assert.equal(logged('assert', string('y')), 'Assertion failed: y');
  const thrown = exceptionDetails => browserError({ method: 'Runtime.exceptionThrown', params: { timestamp: 1, exceptionDetails } }).text;
  assert.equal(thrown({ text: 'Uncaught', exception: { type: 'object', subtype: 'error', description: 'Error: x\n    at f' }, url: 'u', lineNumber: 1 }), 'Uncaught Error: x\n    at f');
  assert.equal(thrown({ text: 'Uncaught (in promise)', exception: string('x'), url: 'u', lineNumber: 1 }), 'Uncaught (in promise) x (u:2)');
  const entry = level => browserError({ method: 'Log.entryAdded', params: { entry: { level, text: 'Failed to load resource', url: 'u', timestamp: 1 } } })?.text;
  assert.equal(entry('error'), 'Failed to load resource (u)');
  assert.equal(entry('warning'), undefined);
  assert.equal(browserError({ id: 1, result: {} }), undefined);
  assert.equal(browserLines('a\nb'), '[browser] a\n[browser] b');
  assert.equal(browserLines('a\n'.repeat(30)).split('\n').length, 13);
  assert.ok(browserLines('a'.repeat(5000)).length < 2100);
});

test('startup recorder keeps errors in order, marks cut messages, caps them, and reports completeness', async () => {
  const recorder = startupRecorder({ length: 10, limit: 3 });
  let barriers = 0;
  const roundTrip = async () => {
    barriers++;
    recorder.record('during barrier');
  };
  recorder.setBarrier(roundTrip);
  recorder.begin();
  recorder.record('a'.repeat(12));
  recorder.record('second');
  recorder.record('third');
  recorder.lost();
  assert.deepEqual(await recorder.finish({ complete: true }), {
    complete: false,
    errors: ['aaaaaaaaa…', 'second', 'third', '… 1 more error was left out.'],
  });
  assert.equal(barriers, 1);
  assert.equal(recorder.active, false);
  assert.equal(await recorder.finish(), null);
  recorder.record('ignored');
  recorder.begin();
  const empty = async () => {};
  recorder.setBarrier(empty);
  assert.deepEqual(await recorder.finish({ complete: false }), { complete: false, errors: [] });
  // Without a live connection a new window is incomplete, not clean.
  recorder.clearBarrier(empty);
  recorder.begin();
  assert.deepEqual(await recorder.finish(), { complete: false, errors: [] });
  // The default limit keeps messages within 2000 characters and marks a cut.
  const full = startupRecorder();
  full.setBarrier(async () => {});
  full.begin();
  full.record(`one\n${'a'.repeat(2500)}`);
  const [long] = (await full.finish()).errors;
  assert.equal(long, `one\n${'a'.repeat(1995)}…`);
  assert.equal(long.length, 2000);
});

test('startup recorder ignores replays when a new window starts disconnected', async () => {
  const recorder = startupRecorder();
  recorder.begin();
  recorder.record('pre-restart replay');
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const roundTrip = async () => { await gate; };
  recorder.setBarrier(roundTrip);
  recorder.resume(roundTrip);
  recorder.record('replay before barrier');
  open();
  await delay(0);
  recorder.record('after reconnect');
  assert.deepEqual(await recorder.finish(), { complete: false, errors: ['after reconnect'] });
  // An initial window has no connection yet and records its replayed startup.
  const initial = startupRecorder();
  initial.begin({ initial: true });
  initial.record('page startup');
  initial.setBarrier(async () => {});
  assert.deepEqual(await initial.finish(), { complete: true, errors: ['page startup'] });
});

test('browser log follows the tab, reconnects without repeating messages, and stops when aborted', async t => {
  const { debugPort, base, methods, sockets } = await cdpFixture(t, undefined, true);
  const printed = [];
  const controller = new AbortController();
  const recorder = startupRecorder();
  recorder.begin({ initial: true });
  const following = followBrowser(debugPort, base, controller.signal, { print: line => printed.push(line), interval: 10, capture: recorder });
  async function until(check) {
    for (let i = 0; i < 200 && !check(); i++) await delay(10);
    assert.ok(check(), JSON.stringify({ methods, printed }));
  }
  function send(text, timestamp) {
    const event = Buffer.from(JSON.stringify({ method: 'Log.entryAdded', params: { entry: { level: 'error', text, timestamp } } }));
    for (const socket of sockets) socket.write(Buffer.concat([Buffer.from([129, event.length]), event]));
  }
  await until(() => methods.length === 2);
  assert.deepEqual(methods, ['Runtime.enable', 'Log.enable']);
  send('first', 1);
  await until(() => printed.length === 1);
  for (const socket of sockets) socket.destroy();
  await until(() => methods.length === 4);
  // A new connection replays the earlier message.
  send('first', 1);
  send('second', 2);
  await until(() => printed.length === 2);
  assert.deepEqual(printed, ['[browser] first', '[browser] second']);
  assert.deepEqual(await recorder.finish(), { complete: false, errors: ['first', 'second'] });
  controller.abort();
  await following;
});

test('replayed errors are skipped without dropping repeated occurrences at the same timestamp', async t => {
  const { debugPort, base, methods, sockets } = await cdpFixture(t, undefined, true);
  const printed = [];
  const controller = new AbortController();
  const recorder = startupRecorder();
  recorder.begin({ initial: true });
  const following = followBrowser(debugPort, base, controller.signal, { print: line => printed.push(line), interval: 10, capture: recorder });
  async function until(check) {
    for (let i = 0; i < 200 && !check(); i++) await delay(10);
    assert.ok(check(), JSON.stringify({ methods, printed }));
  }
  function send(text, timestamp) {
    const event = Buffer.from(JSON.stringify({ method: 'Log.entryAdded', params: { entry: { level: 'error', text, timestamp } } }));
    for (const socket of sockets) socket.write(Buffer.concat([Buffer.from([129, event.length]), event]));
  }
  await until(() => methods.length === 2);
  send('repeat', 1);
  await until(() => printed.length === 1);
  for (const socket of sockets) socket.destroy();
  await until(() => methods.length === 4);
  send('repeat', 1); // Replayed occurrence.
  send('repeat', 1); // Two new occurrences with the same message and timestamp.
  send('repeat', 1);
  await until(() => printed.length === 3);
  assert.deepEqual(printed, ['[browser] repeat', '[browser] repeat', '[browser] repeat']);
  assert.deepEqual(await recorder.finish(), { complete: false, errors: ['repeat', 'repeat', 'repeat'] });
  controller.abort();
  await following;
});
