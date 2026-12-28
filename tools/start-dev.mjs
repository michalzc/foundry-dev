// The one-command development session. `main` builds the project, links its output into
// the Foundry data directory and starts Foundry and Chromium in their own process
// groups. It creates and launches the world through Foundry's HTTP API, whose requests
// differ per generation, and drives the tab over the Chrome DevTools Protocol.
// Other `start-dev` commands find the session through its state file, and
// `restart-world` asks it to act through a Unix socket.
// Helpers are exported for the tests and `foundry-test.mjs`.

import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { access, mkdir, readdir, readFile, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { constants, existsSync } from 'node:fs';
import net from 'node:net';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const runFile = promisify(execFile);

export async function repositoryRoot(git = 'git') {
  try {
    const { stdout } = await runFile(git, ['rev-parse', '--show-toplevel']);
    return stdout.trimEnd();
  } catch {
    throw new Error('Run start-dev inside the project Git checkout.');
  }
}

export async function executable(names, env = process.env) {
  for (const name of names) {
    const candidates = name.includes('/') ? [resolve(name)]
      : (env.PATH ?? '').split(delimiter).map(dir => resolve(dir, name));
    for (const candidate of candidates) {
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch { /* Try the next executable. */ }
    }
  }
  throw new Error(`Executable not found: ${names.join(' or ')}`);
}

export function port(value, fallback) {
  const result = Number(value ?? fallback);
  if (!Number.isInteger(result) || result < 1024 || result > 65535) {
    throw new Error(`Invalid port: ${value}`);
  }
  return result;
}

export async function linkPackage(dataPath, buildPath, type, id) {
  const destination = join(dataPath, 'Data', `${type}s`, id);
  await mkdir(dirname(destination), { recursive: true });
  try {
    await symlink(buildPath, destination, 'dir');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await realpath(destination) !== await realpath(buildPath)) {
      throw new Error(`Package path does not point to this build: ${destination}`, { cause: error });
    }
  }
}

export function stateFile(root, browserProfile) {
  return join(dirname(resolve(root, browserProfile)), 'start-dev.json');
}

export function processRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export async function readState(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

// Readers never see a partial file: write a temporary file, then rename it.
export async function writeState(file, state) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temporary, file);
}

// The running session's control socket, next to its state file.
export function controlPath(file) {
  return join(dirname(file), 'start-dev.sock');
}

// Unix socket paths are limited to 103 bytes on macOS and 107 on Linux.
const SOCKET_PATH_LENGTH = 103;

// Answers one command per connection with one JSON line, { ok, message }.
export async function controlServer(path, handle) {
  if (Buffer.byteLength(path) > SOCKET_PATH_LENGTH) throw new Error(`Socket path too long: ${path}`);
  await rm(path, { force: true });
  const sockets = new Set();
  const answering = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    // A client that goes away does not cancel its command.
    socket.on('error', () => {});
    socket.setEncoding('utf8');
    let answered = false;
    async function answer(line) {
      let result;
      try { result = { ok: true, message: await handle(line) }; }
      catch (error) { result = { ok: false, message: error.message }; }
      await new Promise(accept => socket.end(`${JSON.stringify(result)}\n`, accept));
    }
    const lines = lineSplitter(line => {
      if (answered) return;
      answered = true;
      const pending = answer(line).finally(() => answering.delete(pending));
      answering.add(pending);
    });
    socket.on('data', lines.write);
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(path, accept);
  });
  return {
    // Commands in progress get up to `grace` ms to answer.
    async close(grace = 2000) {
      const closed = new Promise(accept => server.close(accept));
      let timer;
      await Promise.race([Promise.all(answering), new Promise(accept => { timer = setTimeout(accept, grace); })]);
      clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}

export function controlRequest(path, command) {
  return new Promise((accept, reject) => {
    let answer = '';
    const socket = net.connect(path, () => socket.write(`${command}\n`));
    socket.setEncoding('utf8');
    socket.on('data', chunk => { answer += chunk; });
    socket.on('error', error => reject(new Error(`Cannot reach the running start-dev: ${error.message}`)));
    socket.on('close', () => {
      try { accept(JSON.parse(answer)); }
      catch { reject(new Error('start-dev stopped before it answered.')); }
    });
  });
}

export function live(state) {
  return Number.isInteger(state?.pid) && state.pid > 0 && processRunning(state.pid);
}

// Why the state file does not describe a running session.
export function notRunning(state, file) {
  return state ? `Stale state file: process ${state.pid} is not running.` : `start-dev is not running: ${file} does not exist.`;
}

// Exit codes: 0 ready, 1 still starting, 2 not running or stale.
export async function reportStatus(file) {
  const state = await readState(file);
  if (!state) {
    console.error(notRunning(state, file));
    return 2;
  }
  console.log(JSON.stringify(state, null, 2));
  if (!live(state)) {
    console.error(notRunning(state, file));
    return 2;
  }
  return state.ready === true ? 0 : 1;
}

// Children inherit this variable; it identifies their process groups after a
// SIGKILL of start-dev, so a recycled pid is never signalled.
export const SESSION_VARIABLE = 'START_DEV_SESSION';
// Chromium zeroes /proc/<pid>/environ to make room for its process title, so
// it also gets this switch, which it ignores, and is found by its command line.
export const SESSION_SWITCH = '--start-dev-session';

// Environment entries and command-line arguments of a process. Chromium's
// rewritten title joins arguments with spaces instead of NULs.
async function processMarkers(pid) {
  try {
    if (existsSync('/proc/self/environ')) {
      const read = async name => {
        try { return await readFile(`/proc/${pid}/${name}`, 'latin1'); } catch { return ''; }
      };
      return `${await read('environ')}\0${await read('cmdline')}`.split(/[\0\s]+/);
    }
    const { stdout } = await runFile('ps', ['eww', '-o', 'command=', '-p', String(pid)]);
    return stdout.split(/\s+/);
  } catch {
    return undefined;
  }
}

function groupRunning(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// Stops the process groups a killed session left behind. Only groups whose
// leader still carries that session's token, in its environment or command
// line, are signalled.
export async function stopStaleSession(state, timeout = 5000) {
  if (typeof state?.session !== 'string' || !state.session || !Array.isArray(state.groups)) return [];
  const markers = [`${SESSION_VARIABLE}=${state.session}`, `${SESSION_SWITCH}=${state.session}`];
  const owned = [];
  for (const pid of state.groups) {
    if (!Number.isInteger(pid) || pid <= 1) continue;
    const found = await processMarkers(pid);
    if (found?.some(value => markers.includes(value))) owned.push(pid);
  }
  const signal = name => {
    for (const pid of owned) {
      try { process.kill(-pid, name); } catch { /* Already gone. */ }
    }
  };
  signal('SIGTERM');
  const deadline = Date.now() + timeout;
  while (owned.some(groupRunning) && Date.now() < deadline) await delay(100);
  signal('SIGKILL');
  while (owned.some(groupRunning) && Date.now() < deadline + 2000) await delay(50);
  return owned;
}

async function cleanupSession(statePath) {
  const previous = await readState(statePath);
  if (live(previous)) throw new Error(`start-dev is already running (pid ${previous.pid}). See start-dev status.`);
  const leftover = await stopStaleSession(previous);
  const remaining = leftover.filter(groupRunning);
  if (remaining.length) throw new Error(`Could not stop process groups: ${remaining.join(', ')}.`);
  if (leftover.length) console.log(`Stopped ${leftover.length} process group(s) left by start-dev (pid ${previous.pid}).`);
  return leftover.length;
}

// Defaults match Vite 8's watch output: "build started...", "built in 12ms."
// and "Build failed with 1 error:"; "error during build" is Vite's one-shot form.
export const WATCH_PATTERNS = {
  start: 'build started',
  ok: 'built in',
  error: 'Build failed with|error during build',
};

export function watchPatterns(overrides) {
  const patterns = {};
  for (const [name, fallback] of Object.entries(WATCH_PATTERNS)) {
    const source = overrides?.[name] ?? fallback;
    try { patterns[name] = new RegExp(source); }
    catch (error) { throw new Error(`Invalid watchReady.${name} pattern: ${source}`, { cause: error }); }
  }
  return patterns;
}

// Strips colours, and keeps the text after the last carriage return, since
// progress lines overwrite themselves.
export function plainText(line) {
  return line.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').split('\r').at(-1);
}

// Splits a stream into lines, including a final line without a newline.
export function lineSplitter(onLine) {
  let rest = '';
  return {
    write(chunk) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) onLine(line);
    },
    end() {
      if (rest) onLine(rest);
      rest = '';
    },
  };
}

const ERROR_LINES = 40;
const ERROR_LENGTH = 4000;

// A JavaScript stack frame, such as "    at visit (/path/sass.dart.js:2310:47)".
// Frames point into the build tool, and crowd the message out of the error.
export function stackFrame(text) {
  return /^\s+at .*(?::\d+:\d+|<anonymous>|native|index \d+)\)?(?: \{)?$/.test(text);
}

// Follows the watcher's output and publishes each build: { started, at: null,
// ok: null } while it runs, then { started, at, ok, error? }. A failure is
// published once its message has been quiet for `quiet` ms, or when the next
// build starts, so readers see the whole message.
export function buildTracker(patterns, publish, { quiet = 250, now = () => new Date().toISOString() } = {}) {
  let build;
  let errorLines;
  let timer;
  function finishError() {
    clearTimeout(timer);
    timer = undefined;
    if (!errorLines) return;
    const error = errorLines.join('\n').trim().slice(0, ERROR_LENGTH);
    errorLines = undefined;
    build = { started: build?.started ?? now(), at: now(), ok: false, error };
    publish(build);
  }
  function collect(text) {
    if (errorLines.length < ERROR_LINES && !stackFrame(text)) errorLines.push(text);
    clearTimeout(timer);
    timer = setTimeout(finishError, quiet);
  }
  return {
    line(line) {
      const text = plainText(line);
      if (patterns.start.test(text)) {
        finishError();
        build = { started: now(), at: null, ok: null };
        publish(build);
      } else if (errorLines) {
        collect(text);
      } else if (patterns.error.test(text)) {
        errorLines = [];
        collect(text);
      } else if (patterns.ok.test(text)) {
        build = { started: build?.started ?? now(), at: now(), ok: true };
        publish(build);
      }
    },
    close: finishError,
  };
}

// Whether the process has files open in one of the directories; false where
// /proc does not exist.
export async function holdsFiles(pid, directories) {
  let names;
  try { names = await readdir(`/proc/${pid}/fd`); } catch { return false; }
  const prefixes = [];
  for (const directory of directories) {
    try { prefixes.push(`${await realpath(directory)}/`); } catch { /* Not created yet. */ }
  }
  for (const name of names) {
    try {
      const target = await readlink(`/proc/${pid}/fd/${name}`);
      if (prefixes.some(prefix => target.startsWith(prefix))) return true;
    } catch { /* Closed meanwhile. */ }
  }
  return false;
}

async function freePort(number) {
  const server = net.createServer();
  await new Promise((accept, reject) => {
    server.once('error', () => reject(new Error(`Port ${number} is occupied. Stop the existing instance or choose another port.`)));
    server.listen(number, '127.0.0.1', accept);
  });
  await new Promise(accept => server.close(accept));
}

export function foundryClient(base) {
  let cookie = '';
  return async (path, body) => {
    const response = await fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET',
      // Foundry 14 rejects POST requests without a matching Origin; 13 ignores it.
      headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json', Origin: new URL(base).origin } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const session = response.headers.getSetCookie().find(value => value.startsWith('session='));
    if (session) cookie = session.split(';')[0];
    return response;
  };
}

export const SUPPORTED_GENERATIONS = [13, 14];

export function generation(version) {
  const major = Number(String(version).split('.')[0]);
  if (!SUPPORTED_GENERATIONS.includes(major)) {
    throw new Error(`start-dev automatic setup supports Foundry ${SUPPORTED_GENERATIONS.join(' and ')}. Use start-foundry for other versions.`);
  }
  return major;
}

// Foundry 13 creates worlds through the setup route; 14 has a dedicated route.
export function createWorldRequest(major, world, title, system) {
  const body = { action: 'createWorld', id: world, title, system };
  return major >= 14 ? ['/create', { ...body, launch: false }] : ['/setup', body];
}

export async function browserTabs(debugPort) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(5000) });
  return response.json();
}

async function foundryTab(debugPort, base) {
  const tabs = await browserTabs(debugPort);
  const tab = tabs.find(tab => tab.type === 'page' && (tab.url === base || tab.url.startsWith(`${base}/`)));
  if (!tab?.webSocketDebuggerUrl) throw new Error(`Foundry tab not found. Open ${base}/join in Chromium.`);
  return tab;
}

// Sends one command to a tab. `onSent` runs once the browser may have received it.
export async function tabCall(tab, method, params = {}, { timeout = 10000, signal, onSent } = {}) {
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  return new Promise((accept, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      socket.close();
      if (error) reject(error);
      else accept(result);
    };
    const abort = () => finish(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => finish(new Error('Browser command timed out.')), timeout);
    socket.addEventListener('open', () => {
      if (settled) return;
      onSent?.();
      socket.send(JSON.stringify({ id: 1, method, params }));
    });
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); }
      catch { return finish(new Error('Invalid browser response.')); }
      if (message.id !== 1) return;
      const error = message.error?.message || message.result?.errorText;
      finish(error ? new Error(`Browser command failed: ${error}`) : null, message.result);
    });
    socket.addEventListener('error', () => finish(new Error('Browser command failed.')), { once: true });
    socket.addEventListener('close', () => finish(new Error('Browser connection closed.')), { once: true });
  });
}

export async function browserCall(debugPort, base, method, params = {}) {
  return tabCall(await foundryTab(debugPort, base), method, params);
}

// A console argument as text. Errors are described by their stack.
function remoteText(object) {
  if (object.type === 'string') return object.value;
  if (object.unserializableValue) return object.unserializableValue;
  if (object.subtype !== 'error' && object.preview) {
    const { preview } = object;
    const array = preview.subtype === 'array';
    const items = preview.properties.map(({ name, value }) => array ? value : `${name}: ${value}`);
    if (preview.overflow) items.push('…');
    return array ? `[${items.join(', ')}]` : `{${items.join(', ')}}`;
  }
  return object.description ?? String(object.value === undefined ? object.type : object.value);
}

// Fills in the console's format placeholders; %c only styles the text.
function consoleText(args) {
  const rest = [...args];
  let text = '';
  if (rest[0]?.type === 'string') {
    text = rest.shift().value.replace(/%([%csdifoO])/g, (match, kind) => {
      if (kind === '%') return '%';
      if (!rest.length) return match;
      const value = remoteText(rest.shift());
      return kind === 'c' ? '' : value;
    });
    if (!rest.length) return text;
  }
  return [...(text ? [text] : []), ...rest.map(remoteText)].join(' ');
}

const at = (url, line) => url ? ` (${url}${Number.isInteger(line) ? `:${line + 1}` : ''})` : '';

// The error a debugging-protocol event reports, as { text, timestamp }, or undefined.
export function browserError({ method, params }) {
  if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
    return { text: consoleText(params.args), timestamp: params.timestamp };
  }
  if (method === 'Runtime.consoleAPICalled' && params.type === 'assert') {
    return { text: `Assertion failed: ${consoleText(params.args)}`, timestamp: params.timestamp };
  }
  if (method === 'Runtime.exceptionThrown') {
    const { text, exception, url, lineNumber } = params.exceptionDetails;
    const thrown = exception ? ` ${remoteText(exception)}` : '';
    return { text: `${text}${thrown}${thrown.includes('\n') ? '' : at(url, lineNumber)}`, timestamp: params.timestamp };
  }
  if (method === 'Log.entryAdded' && params.entry.level === 'error') {
    const { text, url, lineNumber, timestamp } = params.entry;
    return { text: `${text}${at(url, lineNumber)}`, timestamp };
  }
  return undefined;
}

const BROWSER_LINES = 12;
const BROWSER_LENGTH = 2000;
const STARTUP_ERROR_LENGTH = 2000;
const STARTUP_ERROR_LIMIT = 100;

// Prefixes every line, and trims long messages such as deep stack traces.
export function browserLines(text) {
  const all = text.slice(0, BROWSER_LENGTH).trimEnd().split('\n');
  const lines = all.slice(0, BROWSER_LINES);
  if (text.length > BROWSER_LENGTH || all.length > BROWSER_LINES) lines.push('…');
  return lines.map(line => `[browser] ${line}`).join('\n');
}

// Records the browser errors of one startup window, bounded in size. finish()
// waits for one round trip on the open follow connection, so an error logged
// just before readiness, but delivered after it on another connection, is in
// the record.
export function startupRecorder({ length = STARTUP_ERROR_LENGTH, limit = STARTUP_ERROR_LIMIT } = {}) {
  let capture = null;
  let barrier = null;
  function record(message) {
    if (!capture || capture.waiting) return;
    if (capture.errors.length < limit) {
      const text = String(message);
      capture.errors.push(text.length > length ? `${text.slice(0, length - 1)}…` : text);
    } else {
      capture.omitted += 1;
    }
  }
  return {
    // A new window while the follow connection is down cannot attribute replays
    // to the window: it starts incomplete and ignores them until reconnected.
    begin({ initial = false } = {}) {
      const connected = barrier !== null;
      capture = {
        complete: connected || initial,
        errors: [],
        omitted: 0,
        waiting: !initial && !connected,
      };
    },
    record,
    lost() {
      if (capture) capture.complete = false;
    },
    setBarrier(roundTrip) {
      barrier = roundTrip;
    },
    clearBarrier(roundTrip) {
      if (barrier === roundTrip) barrier = null;
    },
    // Replay finishes before the round trip on the new connection answers.
    resume(roundTrip) {
      const current = capture;
      if (!current?.waiting) return;
      roundTrip().then(() => {
        if (current.waiting) current.waiting = false;
      }, () => {});
    },
    async finish({ complete = true } = {}) {
      if (!capture) return null;
      const current = capture;
      if (!barrier) current.complete = false;
      else {
        try { await barrier(); }
        catch { current.complete = false; }
      }
      // Errors logged while the barrier is in flight still belong to the window.
      capture = null;
      const errors = [...current.errors];
      if (current.omitted) {
        const noun = current.omitted === 1 ? 'error was' : 'errors were';
        errors.push(`… ${current.omitted} more ${noun} left out.`);
      }
      return { complete: current.complete && complete, errors };
    },
    stop() {
      capture = null;
    },
    get active() {
      return capture !== null;
    },
  };
}

// Prints the Foundry tab's errors until aborted. The connection survives reloads
// and navigation; if it closes, e.g. with the tab, it is opened again.
export async function followBrowser(debugPort, base, signal, { print = console.error, interval = 1000, capture } = {}) {
  // Enabling the domains replays every message the page logged so far. Keep
  // counts of what was already delivered; each connection consumes its replay
  // from them, so unseen occurrences at the same timestamp still come through.
  const history = new Map();
  while (!signal.aborted) {
    let barrier;
    try {
      const tab = await foundryTab(debugPort, base);
      if (signal.aborted) return;
      const replayed = new Map(history);
      const socket = new WebSocket(tab.webSocketDebuggerUrl);
      let opened = false;
      const pending = new Map();
      let nextId = 3;
      function settle(id, error) {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        if (error) entry.reject(error);
        else entry.resolve();
      }
      barrier = () => new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(new Error('Browser connection closed.'));
        const id = nextId++;
        // The response comes after any event the browser sent before it on this
        // connection, so queued errors and replays arrive first.
        pending.set(id, { resolve: () => resolve(), reject: error => reject(error) });
        try {
          socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: '0', returnByValue: true } }));
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
      const close = () => socket.close();
      signal.addEventListener('abort', close, { once: true });
      await new Promise(accept => {
        socket.addEventListener('open', () => {
          opened = true;
          capture?.setBarrier(barrier);
          for (const [index, method] of ['Runtime.enable', 'Log.enable'].entries()) {
            socket.send(JSON.stringify({ id: index + 1, method, params: {} }));
          }
          capture?.resume(barrier);
        });
        socket.addEventListener('message', event => {
          // An unexpected event must not end the session.
          try {
            const message = JSON.parse(event.data);
            if (message.id !== undefined && pending.has(message.id)) {
              settle(message.id);
              return;
            }
            const error = browserError(message);
            if (!error) return;
            const signature = `${error.timestamp}\0${error.text}`;
            const count = replayed.get(signature) ?? 0;
            if (count > 0) {
              if (count === 1) replayed.delete(signature);
              else replayed.set(signature, count - 1);
              return;
            }
            history.set(signature, (history.get(signature) ?? 0) + 1);
            capture?.record(error.text);
            print(browserLines(error.text));
          } catch { /* Not a message we understand. */ }
        });
        const disconnected = () => {
          for (const id of [...pending.keys()]) settle(id, new Error('Browser connection closed.'));
          capture?.clearBarrier(barrier);
          if (opened && !signal.aborted) capture?.lost();
          accept();
        };
        socket.addEventListener('error', () => { disconnected(); }, { once: true });
        socket.addEventListener('close', () => { disconnected(); }, { once: true });
        signal.addEventListener('abort', accept, { once: true });
      });
      signal.removeEventListener('abort', close);
    } catch { /* No Foundry tab at the moment. */ }
    await delay(interval, undefined, { signal }).catch(() => {});
  }
}

// Serialized into the browser; keep all dependencies in the arguments.
export async function activateModule(config, clientGame, utils) {
  if (!clientGame?.ready || !clientGame.user?.isGM) return { state: 'login' };
  if (clientGame.world.id !== config.worldId || clientGame.system.id !== config.worldSystem) {
    throw new Error('Module activation refused: unexpected world or system.');
  }
  if (!clientGame.user.can('SETTINGS_MODIFY')) throw new Error('GM cannot modify world settings.');
  const current = clientGame.settings.get('core', 'moduleConfiguration');
  const next = { ...current };
  const visited = new Set();
  function compatible(version, bounds, name, majorMaximum = false) {
    if (bounds?.minimum && utils.isNewerVersion(bounds.minimum, version)) {
      throw new Error(`${name} requires at least ${bounds.minimum}; installed: ${version}.`);
    }
    if (bounds?.maximum && utils.isNewerVersion(version, bounds.maximum,
      { majorOnly: majorMaximum && Number.isInteger(Number(bounds.maximum)) })) {
      throw new Error(`${name} supports at most ${bounds.maximum}; installed: ${version}.`);
    }
  }
  function visit(id) {
    if (visited.has(id)) return;
    const module = clientGame.modules.get(id);
    if (!module) throw new Error(`Required module is not installed or compatible: ${id}.`);
    if (module.incompatibleWithCoreVersion) throw new Error(`Module ${id} is incompatible with Foundry.`);
    visited.add(id);
    const systems = Array.from(module.relationships.systems ?? []);
    const supported = systems.find(system => system.id === config.worldSystem);
    if (systems.length && !supported) throw new Error(`Module ${id} does not support ${config.worldSystem}.`);
    compatible(clientGame.system.version, supported?.compatibility, `Module ${id} / system`, true);
    for (const dependency of module.relationships.requires ?? []) {
      if (dependency.type && dependency.type !== 'module') continue;
      const installed = clientGame.modules.get(dependency.id);
      if (!installed) throw new Error(`Required module is not installed: ${dependency.id} (required by ${id}).`);
      compatible(installed.version, dependency.compatibility, `Module ${dependency.id}`);
      visit(dependency.id);
    }
    next[id] = true;
  }
  visit(config.packageId);
  const changed = [...visited].some(id => current[id] !== true);
  if (changed) await clientGame.settings.set('core', 'moduleConfiguration', next);
  return { state: changed ? 'reload' : 'ready', active: [...visited].every(id => clientGame.modules.get(id).active) };
}

// Serialized into the browser; keep all dependencies in the arguments.
export function joinWorld(user, page, clientGame) {
  if (clientGame?.ready && clientGame.user) {
    if (clientGame.user.name !== user) throw new Error(`Logged in as ${clientGame.user.name}, not ${user}.`);
    return { state: 'ready' };
  }
  if (page.location.pathname !== '/join' || page.startDevJoin) return { state: 'loading' };
  // Foundry 14 names the field userId; 13 used userid.
  const select = page.document.querySelector('select[name="userId"], select[name="userid"]');
  const button = page.document.querySelector('button[name="join"]');
  if (!select || !button) return { state: 'loading' };
  const option = Array.from(select.options).find(option => option.textContent.trim() === user);
  if (!option) throw new Error(`User not found on the join screen: ${user}.`);
  // Foundry disables users that are still connected, e.g. from a previous session.
  if (option.disabled) return { state: 'loading' };
  select.value = option.value;
  page.startDevJoin = true;
  button.click();
  return { state: 'joining' };
}

// Serialized into the browser; keep all dependencies in the arguments. Only a GM's
// session may return the world to Setup.
export async function shutDownWorld(clientGame, send) {
  if (!clientGame?.ready || !clientGame.user?.isGM) return { state: 'login' };
  const response = await send('/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Foundry 14 reads action; 13 reads shutdown.
    body: JSON.stringify({ action: 'worldShutdown', shutdown: true }),
    redirect: 'manual',
  });
  return { state: 'sent', status: response.status };
}

// Returns false if no GM is logged in to the Foundry tab.
export async function shutDownBrowserWorld(debugPort, base) {
  const expression = `(${shutDownWorld.toString()})(typeof game === 'undefined' ? undefined : game, (...args) => fetch(...args))`;
  let result;
  try {
    result = await browserCall(debugPort, base, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  } catch (error) {
    // The shutdown navigates the tab, perhaps before the answer arrives.
    if (/Execution context was destroyed|Inspected target navigated/.test(error.message)) return true;
    throw error;
  }
  const value = evaluatedValue(result);
  if (value?.status >= 400) throw new Error(`Foundry refused to return the world to Setup (HTTP ${value.status}).`);
  return value?.state === 'sent';
}

// The value of a Runtime.evaluate answer; throws what the page threw.
export function evaluatedValue({ exceptionDetails, result }) {
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result?.value;
}

// Evaluates the expression in the Foundry tab. Returns undefined while the tab navigates.
async function tryEvaluate(debugPort, base, expression) {
  let answer;
  try {
    answer = await browserCall(debugPort, base, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  } catch (error) {
    if (/Execution context was destroyed|Cannot find context|Foundry tab not found/.test(error.message)) return undefined;
    throw error;
  }
  return evaluatedValue(answer);
}

// Evaluates the expression in the Foundry tab until it returns { state: 'ready' },
// treating a navigation in progress as not ready yet.
async function evaluateUntilReady(debugPort, base, expression, waitFor, timeout) {
  await waitFor(async () => {
    return (await tryEvaluate(debugPort, base, expression))?.state === 'ready';
  }, timeout);
}

// Serialized into the browser; keep all dependencies in the arguments.
export function webglAvailable(page) {
  return ['webgl2', 'webgl'].some(name => {
    try { return Boolean(page.document.createElement('canvas').getContext(name)); }
    catch { return false; }
  });
}

// Whether the Foundry tab can use WebGL. Retries a refusal for `grace` ms, because
// the browser's GPU process may still be starting.
export async function browserWebGL(debugPort, base, waitFor, grace = 3000) {
  const expression = `(${webglAvailable.toString()})(window)`;
  let available = false;
  let deadline;
  await waitFor(async () => {
    const value = await tryEvaluate(debugPort, base, expression);
    if (value === undefined) return false;
    available = value === true;
    deadline ??= Date.now() + grace;
    return available || Date.now() >= deadline;
  }, 30000);
  return available;
}

function joinExpression(user) {
  return `(${joinWorld.toString()})(${JSON.stringify(user)}, window, typeof game === 'undefined' ? undefined : game)`;
}

export async function joinBrowserWorld(debugPort, base, user, waitFor) {
  console.log(`Joining the development world as ${user}.`);
  await evaluateUntilReady(debugPort, base, joinExpression(user), waitFor, 120000);
}

// The old page keeps this marker until the reload replaces it, so the wait never
// mistakes the old page for the reloaded one.
const RELOAD_MARKER = 'startDevReloading';

export async function reloadBrowser(debugPort, base, user, waitFor) {
  await browserCall(debugPort, base, 'Runtime.evaluate', { expression: `window.${RELOAD_MARKER} = true`, returnByValue: true });
  await browserCall(debugPort, base, 'Page.reload', { ignoreCache: true });
  await evaluateUntilReady(debugPort, base,
    `({ state: window.${RELOAD_MARKER} || document.readyState !== 'complete' ? 'loading' : 'ready' })`, waitFor, 120000);
  // Waits for game.ready, and joins again if the reload lost the session.
  if (user) await evaluateUntilReady(debugPort, base, joinExpression(user), waitFor, 120000);
}

export async function poll(check, timeout, message, interval = 100) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() >= deadline) throw new Error(message);
    await delay(interval);
  }
}

// Waits until no build runs and `settle` ms have passed since `since`, which
// gives the watcher time to notice an edit made just before. Returns the latest
// build. A build in progress is waited for even if it started before `since`.
export async function waitForBuild(read, since, { settle = 1000, timeout = 300000, interval = 100 } = {}) {
  let build;
  await poll(async () => {
    const state = await read();
    if (!live(state)) throw new Error('start-dev is not running.');
    build = state.build;
    return build?.ok !== null && Date.now() - since >= settle;
  }, timeout, 'Timed out waiting for the watcher to finish the build.', interval);
  return build;
}

// Exit codes: 0 reloaded, 1 the build or the reload failed, 2 not running.
export async function reloadSession(file, options = {}) {
  const since = Date.now();
  const state = await readState(file);
  if (!live(state)) {
    console.error(notRunning(state, file));
    return 2;
  }
  if (state.ready !== true) {
    console.error('start-dev is still starting, or its world is not running after restart-world. See start-dev status.');
    return 1;
  }
  if (!state.watch) {
    console.error('start-dev runs without --watch, so nothing rebuilds after an edit.');
    return 1;
  }
  const build = await waitForBuild(() => readState(file), since, options);
  if (build && !build.ok) {
    console.error(`Build failed; not reloading.\n${build.error ?? ''}`.trimEnd());
    return 1;
  }
  await reloadBrowser(state.debugPort, state.base, state.joined,
    (check, timeout) => poll(check, timeout, 'Timed out waiting for the Foundry tab to reload.', 250));
  console.log(`Reloaded ${state.base}${build?.at ? ` after the build finished at ${build.at}` : ''}.`);
  return 0;
}

// Exit codes: 0 restarted, 1 the restart failed, 2 not running.
export async function restartSession(file) {
  const state = await readState(file);
  if (!live(state)) {
    console.error(notRunning(state, file));
    return 2;
  }
  if (!state.control) {
    console.error('start-dev is still starting, or has no control socket. See its output.');
    return 1;
  }
  const answer = await controlRequest(state.control, 'restart-world');
  (answer.ok ? console.log : console.error)(answer.message);
  return answer.ok ? 0 : 1;
}

export async function enableBrowserModule(debugPort, base, config, waitFor, joined = false) {
  if (!joined) console.log('Join the development world as GM in Chromium to enable the project module.');
  let reloaded = false;
  await waitFor(async () => {
    const expression = `(${activateModule.toString()})(${JSON.stringify(config)}, typeof game === 'undefined' ? undefined : game, typeof foundry === 'undefined' ? undefined : foundry.utils)`;
    const status = await tryEvaluate(debugPort, base, expression);
    if (status?.state === 'reload') {
      if (reloaded) throw new Error('Module activation did not persist after reload.');
      await browserCall(debugPort, base, 'Page.reload');
      reloaded = true;
      return false;
    }
    if (status?.state === 'ready' && !status.active) {
      if (reloaded) throw new Error('Module is enabled but did not become active after reload.');
      await browserCall(debugPort, base, 'Page.reload');
      reloaded = true;
      return false;
    }
    return status?.state === 'ready' && status.active;
  }, 600000);
}

export const TEST_USAGE = 'start-dev test [--suite=<name>]... [--timeout=<ms>] [--fail-fast] [--verbose | --json]';
const HEADLESS_SWITCHES = ['--headless=new', '--window-size=1400,900'];

export async function main(config, args = process.argv.slice(3)) {
  if (args.includes('--help')) {
    console.log(`Usage: start-dev [--watch] [--join[=<user>]] [--headless]\n       start-dev status\n       start-dev cleanup\n       start-dev reload\n       start-dev restart-world\n       ${TEST_USAGE}\nEnvironment: CHROMIUM_BIN, CHROMIUM_DEBUG_PORT, CHROMIUM_HEADLESS, FOUNDRY_WORLD, FOUNDRY_PORT, FOUNDRY_DATA_PATH\nOptional setup credentials: FOUNDRY_ADMIN_USERNAME, FOUNDRY_ADMIN_PASSWORD`);
    return;
  }
  if (args[0] === 'status') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    return reportStatus(stateFile(await repositoryRoot(config.git), config.browserProfile));
  }
  if (args[0] === 'cleanup') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    const stopped = await cleanupSession(stateFile(await repositoryRoot(config.git), config.browserProfile));
    if (!stopped) console.log('No matching stale process groups found.');
    return;
  }
  if (args[0] === 'reload') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    return reloadSession(stateFile(await repositoryRoot(config.git), config.browserProfile), { settle: config.watchReady?.wait });
  }
  if (args[0] === 'restart-world') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    return restartSession(stateFile(await repositoryRoot(config.git), config.browserProfile));
  }
  if (args[0] === 'test') {
    const { testSession } = await import('./foundry-test.mjs');
    const root = await repositoryRoot(config.git);
    return testSession(config, root, stateFile(root, config.browserProfile), args.slice(1));
  }
  if (args.some(arg => !['--watch', '--join', '--headless'].includes(arg) && !arg.startsWith('--join='))) {
    throw new Error('Unknown argument. Use --help.');
  }
  const joinArgument = args.findLast(arg => arg === '--join' || arg.startsWith('--join='));
  const joinUser = joinArgument?.startsWith('--join=') ? joinArgument.slice('--join='.length)
    : joinArgument ? config.autoJoin || 'Gamemaster' : config.autoJoin;
  if (joinUser === '') throw new Error('--join requires a user name.');
  const major = generation(config.foundryVersion);
  const patterns = watchPatterns(config.watchReady);
  const env = process.env;
  const headless = args.includes('--headless') || env.CHROMIUM_HEADLESS === '1';
  if (headless && config.packageType === 'module' && !joinUser) {
    throw new Error('Headless mode needs --join or autoJoin for modules: a GM must be logged in to enable them.');
  }
  const ROOT = await repositoryRoot(config.git);
  const chromium = await executable(env.CHROMIUM_BIN ? [env.CHROMIUM_BIN] : ['chromium', 'chromium-browser']);
  const launcher = await executable([config.foundryLauncher]);
  const foundryPort = port(env.FOUNDRY_PORT, config.port);
  const debugPort = port(env.CHROMIUM_DEBUG_PORT, config.debugPort);
  if (foundryPort === debugPort) throw new Error('Foundry and Chromium need different ports.');
  const world = env.FOUNDRY_WORLD || config.worldId;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(world)) throw new Error('FOUNDRY_WORLD must be a lowercase slug.');
  const dataPath = resolve(ROOT, env.FOUNDRY_DATA_PATH || 'foundryvtt-data');
  const manifest = join(dataPath, 'Data', 'worlds', world, 'world.json');
  const profile = resolve(ROOT, config.browserProfile);
  const base = `http://127.0.0.1:${foundryPort}`;
  const request = foundryClient(base);
  const statePath = stateFile(ROOT, config.browserProfile);
  await cleanupSession(statePath);
  await freePort(foundryPort);
  await freePort(debugPort);
  const children = new Set();
  const groups = new Set();
  // Children stopped on purpose while the session goes on.
  const retired = new Set();
  let stopping = false;
  let failure;
  const session = randomUUID();
  const childEnv = { ...env, FOUNDRY_DATA_PATH: dataPath, FOUNDRY_PORT: String(foundryPort), [SESSION_VARIABLE]: session };
  delete childEnv.FOUNDRY_ADMIN_PASSWORD;
  delete childEnv.FOUNDRY_ADMIN_USERNAME;
  function start(command, args, extraEnv = {}, required = true, stdio = 'inherit') {
    // A restart-world still in progress must not start anything during shutdown.
    if (stopping) throw new Error('start-dev is stopping.');
    const child = spawn(command, args, { cwd: ROOT, env: { ...childEnv, ...extraEnv }, stdio, detached: true });
    children.add(child);
    child.on('spawn', () => {
      groups.add(child.pid);
      updateState({ groups: [...groups] }).catch(error => { failure = error; });
    });
    child.on('error', error => { failure = error; children.delete(child); });
    child.on('exit', (code, signal) => {
      children.delete(child);
      if (!required) groups.delete(child.pid);
      if (required && !stopping && !retired.has(child)) failure = new Error(`${command} exited (${signal || code}).`);
    });
    return child;
  }
  function signalChildren(signal) {
    for (const pid of groups) {
      try { process.kill(-pid, signal); }
      catch (error) {
        if (error.code === 'ESRCH') groups.delete(pid);
        else console.error(error.message);
      }
    }
  }
  const browserLog = new AbortController();
  const startup = startupRecorder();
  const stop = () => { stopping = true; browserLog.abort(); signalChildren('SIGTERM'); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const state = {
    pid: process.pid, base, debugPort, world, watch: args.includes('--watch'),
    ready: false, joined: null, startup: null, build: null, session, groups: [], control: null,
  };
  let ownsState = false;
  let finished = false;
  let writing = Promise.resolve();
  // Serialized, so concurrent updates never share the temporary file.
  function updateState(changes) {
    Object.assign(state, changes);
    if (finished) return writing;
    ownsState = true;
    writing = writing.catch(() => {}).then(() => writeState(statePath, state));
    return writing;
  }
  async function waitFor(check, timeout = 120000, timeoutMessage = 'Timed out waiting for startup. See the logs above.') {
    const deadline = Date.now() + timeout;
    while (!stopping) {
      if (failure) throw failure;
      if (await check()) return;
      if (Date.now() >= deadline) throw new Error(timeoutMessage);
      await delay(500);
    }
    throw new Error('Startup cancelled.');
  }
  const PIPED = ['inherit', 'pipe', 'pipe'];
  // Piped children are still echoed, in colour when start-dev runs in a terminal.
  const colour = process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined ? { FORCE_COLOR: '1' } : {};
  function echo(child, onLine, onEnd = () => {}) {
    for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      const lines = lineSplitter(onLine);
      stream.setEncoding('utf8');
      stream.on('data', chunk => { output.write(chunk); lines.write(chunk); });
      stream.on('end', () => { lines.end(); onEnd(); });
    }
  }
  // Returns whether the build succeeded. `capture` keeps the end of a failed
  // build's output as its error.
  async function runBuild(capture = false) {
    const started = new Date().toISOString();
    await updateState({ build: { started, at: null, ok: null } });
    const build = start(await executable([config.buildCommand[0]]), config.buildCommand.slice(1),
      capture ? colour : {}, false, capture ? PIPED : 'inherit');
    const tail = [];
    if (capture) echo(build, line => {
      const text = plainText(line);
      if (!stackFrame(text)) tail.push(text);
      if (tail.length > ERROR_LINES) tail.shift();
    });
    const closed = new Promise(accept => build.once('close', accept));
    const code = await new Promise((accept, reject) => {
      build.once('exit', accept);
      build.once('error', reject);
    });
    // Collect the last output, unless a background process keeps the pipes open.
    if (capture) await Promise.race([closed, delay(1000)]);
    const ok = code === 0;
    const error = tail.join('\n').trim().slice(-ERROR_LENGTH);
    await updateState({ build: { started, at: new Date().toISOString(), ok, ...(capture && !ok ? { error } : {}) }, groups: [...groups] });
    return ok;
  }
  // Creates the world if it does not exist, launches it and waits until it is active.
  async function launchWorld(created, timeout, timeoutMessage) {
    let prompted = '';
    let launched = false;
    let needsManualSetup = false;
    let authenticated = false;
    await waitFor(async () => {
      const statusResponse = await request('/api/status');
      if (!statusResponse.ok) throw new Error('Foundry status endpoint failed.');
      const status = await statusResponse.json();
      if (status.active) {
        if (status.world !== world || status.system !== config.worldSystem) {
          throw new Error(`Unexpected active world: ${status.world} (${status.system}).`);
        }
        return true;
      }
      const home = await request('/');
      const location = home.headers.get('location');
      if (location === '/join' || location === '/game') return false;
      if (location === '/license') {
        if (headless) throw new Error('Foundry needs its license entered or accepted. Run start-dev once without headless mode.');
        if (prompted !== 'license') console.log('Accept the Foundry license in Chromium to continue.');
        prompted = 'license';
        return false;
      }
      if (launched || needsManualSetup) return false;
      if (env.FOUNDRY_ADMIN_PASSWORD && !authenticated) {
        authenticated = true;
        await request('/auth', { adminPassword: env.FOUNDRY_ADMIN_PASSWORD, adminUsername: env.FOUNDRY_ADMIN_USERNAME ?? null });
      }
      const response = await request(...(created
        ? ['/setup', { action: 'launchWorld', world }]
        : createWorldRequest(major, world, config.worldTitle, config.worldSystem)));
      if (response.status === 401 || response.status === 403) {
        if (headless) throw new Error(`Administrator authentication required to set up ${world}. Set FOUNDRY_ADMIN_PASSWORD, or run start-dev without headless mode.`);
        if (prompted !== 'auth') console.log(`Administrator authentication required. Create/launch ${world} in Chromium, or restart with FOUNDRY_ADMIN_PASSWORD set.`);
        prompted = 'auth';
        needsManualSetup = true;
        return false;
      }
      if (!response.ok) throw new Error(`Foundry setup failed (HTTP ${response.status}).`);
      const result = await response.json();
      if (result.error) throw new Error(`Foundry setup: ${result.error}`);
      if (created) launched = true;
      created = true;
      return false;
    }, timeout, timeoutMessage);
  }
  // Opens the active world in the Foundry tab, joined and with the module enabled as configured.
  async function openWorld() {
    await browserCall(debugPort, base, 'Page.navigate', { url: `${base}/join` });
    if (joinUser) await joinBrowserWorld(debugPort, base, joinUser, (check, timeout) => waitFor(check, timeout,
      `Timed out joining as ${joinUser}. The user must exist and have no password.`));
    if (config.packageType === 'module') await enableBrowserModule(debugPort, base, {
      worldId: world, worldSystem: config.worldSystem, packageId: config.packageId,
    }, (check, timeout) => waitFor(check, timeout, 'Timed out waiting for GM login and module activation.'), Boolean(joinUser));
  }
  // The startup capture stays open until the watcher and control socket are
  // ready, just before readiness is published and World ready: is printed.
  async function markReady(extra = {}) {
    if (state.watch) await startWatcher();
    const record = await startup.finish({ complete: Boolean(joinUser) });
    await updateState({ ready: true, joined: joinUser || null, startup: record, ...extra });
  }
  let watcher;
  async function startWatcher() {
    // Piped, so each build's result reaches the state file.
    const child = start(await executable([config.watchCommand[0]]), config.watchCommand.slice(1), colour, true, PIPED);
    watcher = child;
    const tracker = buildTracker(patterns, build => {
      if (!retired.has(child)) updateState({ build }).catch(error => { failure = error; });
    });
    echo(child, tracker.line, tracker.close);
  }
  async function stopWatcher() {
    if (!watcher) return;
    const { pid } = watcher;
    retired.add(watcher);
    watcher = undefined;
    const signal = name => { try { process.kill(-pid, name); } catch { /* Already gone. */ } };
    signal('SIGTERM');
    const deadline = Date.now() + 5000;
    while (groupRunning(pid) && Date.now() < deadline) await delay(50);
    signal('SIGKILL');
    groups.delete(pid);
    await updateState({ groups: [...groups] });
  }
  let foundry;
  async function worldActive() {
    const response = await request('/api/status');
    if (!response.ok) throw new Error('Foundry status endpoint failed.');
    return (await response.json()).active;
  }
  async function closeWorld() {
    let sent = await shutDownBrowserWorld(debugPort, base);
    if (!sent && joinUser) {
      await browserCall(debugPort, base, 'Page.navigate', { url: `${base}/join` });
      await joinBrowserWorld(debugPort, base, joinUser, (check, timeout) => waitFor(check, timeout,
        `Timed out joining as ${joinUser}. The user must exist and have no password.`));
      sent = await shutDownBrowserWorld(debugPort, base);
    }
    if (!sent) throw new Error('Only a GM can restart the world. Join as GM in Chromium, or start start-dev with --join and a GM user.');
    await waitFor(async () => !(await worldActive()), 30000, 'Timed out returning the world to Setup.');
    // Leave the closed world's page before its own delayed redirect.
    await browserCall(debugPort, base, 'Page.navigate', { url: `${base}/setup` });
    // Foundry reports the world inactive before it has closed its databases.
    await delay(1000);
    await waitFor(async () => !(await holdsFiles(foundry.pid, [resolve(ROOT, config.outputDirectory), dirname(manifest)])),
      30000, 'Timed out waiting for Foundry to close the world databases.');
  }
  let restarting = false;
  async function restartWorld() {
    if (restarting) throw new Error('The world is already restarting.');
    restarting = true;
    const before = { ready: state.ready, joined: state.joined, startup: state.startup };
    try {
      console.log('Restarting the development world.');
      // After a failed restart the world is still in Setup. Checked first: if
      // Foundry does not answer, the session's state stays as it was.
      const active = await worldActive();
      startup.begin();
      await updateState({ ready: false, joined: null, startup: null });
      if (active) {
        try { await closeWorld(); }
        catch (error) {
          // Refused: the session carries on as before.
          if (await worldActive().catch(() => false)) await updateState(before);
          throw error;
        }
      }
      // The watcher writes to the same output as the build.
      await stopWatcher();
      if (!await runBuild(true)) {
        throw new Error(`Build failed; the world stays in Setup. Fix it and run start-dev restart-world again.\n${state.build.error}`.trimEnd());
      }
      await launchWorld(true, 120000, 'Timed out launching the world. See the output of start-dev.');
      await openWorld();
      await markReady();
      const message = `World restarted: ${base}/${joinUser ? `game (joined as ${joinUser})` : 'join'}`;
      console.log(message);
      return message;
    } catch (cause) {
      startup.stop();
      // Stopping kills the build and cancels every wait, so the error misleads.
      const error = stopping ? new Error('start-dev was stopped during the restart.', { cause }) : cause;
      console.error(`Restarting the world failed: ${error.message}`);
      throw error;
    } finally {
      restarting = false;
    }
  }
  let control;
  async function startControl() {
    const path = controlPath(statePath);
    try {
      control = await controlServer(path, command => {
        if (command !== 'restart-world') throw new Error(`Unknown command: ${command}`);
        return restartWorld();
      });
      return path;
    } catch (error) {
      console.error(`start-dev restart-world is unavailable: ${error.message}`);
      return null;
    }
  }
  try {
    await updateState({});
    let existing;
    try { existing = JSON.parse(await readFile(manifest, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existing && (existing.id !== world || existing.system !== config.worldSystem)) {
      throw new Error(`World ${world} does not match the configured development world.`);
    }
    // Build before Foundry opens any compendium databases.
    if (!await runBuild() || stopping) throw new Error('Build failed or was cancelled.');
    await linkPackage(dataPath, resolve(ROOT, config.outputDirectory), config.packageType, config.packageId);
    await mkdir(profile, { recursive: true });
    // A missing requested world leaves Foundry in setup. Always override a
    // persisted default world: an empty --world value does not clear it in v14.
    // Without IP discovery, clients that join before the external IP lookup
    // finishes no longer fail to load (Foundry 14 getInvitationLinks).
    foundry = start(launcher, [`--world=${world}`, '--noipdiscovery'], {
      FOUNDRY_WORLD: world,
    });
    await waitFor(async () => {
      try { return (await request('/')).status < 400; }
      catch { return false; }
    });
    start(chromium, [
      ...(config.browserArgs ?? []),
      `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`, '--no-first-run',
      ...(headless ? HEADLESS_SWITCHES : []), `${SESSION_SWITCH}=${session}`, base,
    ]);
    await waitFor(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(2000) });
        return response.ok && Boolean((await response.json()).webSocketDebuggerUrl);
      } catch { return false; }
    });
    startup.begin({ initial: true });
    followBrowser(debugPort, base, browserLog.signal, { capture: startup });
    if (!await browserWebGL(debugPort, base, waitFor)) {
      const reason = 'Chromium has no WebGL (neither webgl2 nor webgl), which every Foundry page needs to load.';
      if (headless) throw new Error(`${reason} Give it GPU access, e.g. development.browserArgs = [ "--enable-gpu" ], or run start-dev without headless mode. See "WebGL" in the foundry-dev README.`);
      console.error(`Warning: ${reason} See "WebGL" in the foundry-dev README.`);
    }
    await launchWorld(Boolean(existing), 600000);
    await openWorld();
    await markReady({ control: await startControl() });
    console.log(`World ready: ${base}/${joinUser ? `game (joined as ${joinUser})` : 'join'}\nMCP browser endpoint: http://127.0.0.1:${debugPort}\nPress Ctrl+C to stop.`);
    while (!stopping) {
      if (failure) throw failure;
      await delay(500);
    }
  } finally {
    stop();
    const deadline = Date.now() + 5000;
    while (children.size && Date.now() < deadline) await delay(100);
    signalChildren('SIGKILL');
    await control?.close();
    finished = true;
    await writing.catch(() => {});
    if (ownsState) await rm(statePath, { force: true });
    // Last, so a second signal does not interrupt the cleanup.
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  readFile(process.argv[2], 'utf8').then(JSON.parse).then(config => main(config))
    .then(code => {
      if (code) process.exitCode = code;
      // An abandoned suite's connection stays open until a busy tab answers, so
      // exit once the report is written.
      if (process.argv[3] === 'test') process.stdout.write('', () => process.stderr.write('', () => process.exit()));
    })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
