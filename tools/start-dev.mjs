import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { access, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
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

function live(state) {
  return Number.isInteger(state?.pid) && state.pid > 0 && processRunning(state.pid);
}

// Exit codes: 0 ready, 1 still starting, 2 not running or stale.
export async function reportStatus(file) {
  const state = await readState(file);
  if (!state) {
    console.error(`start-dev is not running: ${file} does not exist.`);
    return 2;
  }
  console.log(JSON.stringify(state, null, 2));
  if (!live(state)) {
    console.error(`Stale state file: process ${state.pid} is not running.`);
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
    if (errorLines.length < ERROR_LINES) errorLines.push(text);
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

export async function browserCall(debugPort, base, method, params = {}) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(5000) });
  const tabs = await response.json();
  const tab = tabs.find(tab => tab.type === 'page' && (tab.url === base || tab.url.startsWith(`${base}/`)));
  if (!tab?.webSocketDebuggerUrl) throw new Error(`Foundry tab not found. Open ${base}/join in Chromium.`);
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  return new Promise((accept, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else accept(result);
    };
    const timer = setTimeout(() => finish(new Error('Browser command timed out.')), 10000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method, params })));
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

function retryable(error) {
  return /Execution context was destroyed|Cannot find context|Foundry tab not found/.test(error.message);
}

// Evaluates the expression in the Foundry tab until it returns { state: 'ready' },
// treating a navigation in progress as not ready yet.
async function evaluateUntilReady(debugPort, base, expression, waitFor, timeout) {
  await waitFor(async () => {
    let result;
    try {
      result = await browserCall(debugPort, base, 'Runtime.evaluate', { expression, returnByValue: true });
    } catch (error) {
      if (retryable(error)) return false;
      throw error;
    }
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result?.value?.state === 'ready';
  }, timeout);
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
    console.error(state ? `Stale state file: process ${state.pid} is not running.` : `start-dev is not running: ${file} does not exist.`);
    return 2;
  }
  if (state.ready !== true) {
    console.error('start-dev is still starting. Wait for start-dev status first.');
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

export async function enableBrowserModule(debugPort, base, config, waitFor, joined = false) {
  if (!joined) console.log('Join the development world as GM in Chromium to enable the project module.');
  let reloaded = false;
  await waitFor(async () => {
    const expression = `(${activateModule.toString()})(${JSON.stringify(config)}, typeof game === 'undefined' ? undefined : game, typeof foundry === 'undefined' ? undefined : foundry.utils)`;
    let result;
    try {
      result = await browserCall(debugPort, base, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    } catch (error) {
      if (retryable(error)) return false;
      throw error;
    }
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    const status = result.result?.value;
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

export async function main(config, args = process.argv.slice(3)) {
  if (args.includes('--help')) {
    console.log('Usage: start-dev [--watch] [--join[=<user>]]\n       start-dev status\n       start-dev reload\nEnvironment: CHROMIUM_BIN, CHROMIUM_DEBUG_PORT, FOUNDRY_WORLD, FOUNDRY_PORT, FOUNDRY_DATA_PATH\nOptional setup credentials: FOUNDRY_ADMIN_USERNAME, FOUNDRY_ADMIN_PASSWORD');
    return;
  }
  if (args[0] === 'status') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    return reportStatus(stateFile(await repositoryRoot(config.git), config.browserProfile));
  }
  if (args[0] === 'reload') {
    if (args.length > 1) throw new Error('Unknown argument. Use --help.');
    return reloadSession(stateFile(await repositoryRoot(config.git), config.browserProfile));
  }
  if (args.some(arg => arg !== '--watch' && arg !== '--join' && !arg.startsWith('--join='))) {
    throw new Error('Unknown argument. Use --help.');
  }
  const joinArgument = args.findLast(arg => arg === '--join' || arg.startsWith('--join='));
  const joinUser = joinArgument?.startsWith('--join=') ? joinArgument.slice('--join='.length)
    : joinArgument ? config.autoJoin || 'Gamemaster' : config.autoJoin;
  if (joinUser === '') throw new Error('--join requires a user name.');
  const major = generation(config.foundryVersion);
  const patterns = watchPatterns(config.watchReady);
  const ROOT = await repositoryRoot(config.git);
  const env = process.env;
  const chromium = await executable(env.CHROMIUM_BIN ? [env.CHROMIUM_BIN] : ['chromium', 'chromium-browser']);
  const launcher = await executable([config.foundryLauncher]);
  const foundryPort = port(env.FOUNDRY_PORT, config.port);
  const debugPort = port(env.CHROMIUM_DEBUG_PORT, config.debugPort);
  if (foundryPort === debugPort) throw new Error('Foundry and Chromium need different ports.');
  const world = env.FOUNDRY_WORLD || config.worldId;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(world)) throw new Error('FOUNDRY_WORLD must be a lowercase slug.');
  const dataPath = resolve(ROOT, env.FOUNDRY_DATA_PATH || 'foundryvtt-data');
  const profile = resolve(ROOT, config.browserProfile);
  const base = `http://127.0.0.1:${foundryPort}`;
  const request = foundryClient(base);
  const statePath = stateFile(ROOT, config.browserProfile);
  const previous = await readState(statePath);
  if (live(previous)) throw new Error(`start-dev is already running (pid ${previous.pid}). See start-dev status.`);
  const leftover = await stopStaleSession(previous);
  if (leftover.length) console.log(`Stopped ${leftover.length} process group(s) left by start-dev (pid ${previous.pid}).`);
  await freePort(foundryPort);
  await freePort(debugPort);
  const children = new Set();
  const groups = new Set();
  let stopping = false;
  let failure;
  const session = randomUUID();
  const childEnv = { ...env, FOUNDRY_DATA_PATH: dataPath, FOUNDRY_PORT: String(foundryPort), [SESSION_VARIABLE]: session };
  delete childEnv.FOUNDRY_ADMIN_PASSWORD;
  delete childEnv.FOUNDRY_ADMIN_USERNAME;
  function start(command, args, extraEnv = {}, required = true, stdio = 'inherit') {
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
      if (required && !stopping) failure = new Error(`${command} exited (${signal || code}).`);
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
  const stop = () => { stopping = true; signalChildren('SIGTERM'); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const state = {
    pid: process.pid, base, debugPort, world, watch: args.includes('--watch'),
    ready: false, joined: null, build: null, session, groups: [],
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
  try {
    await updateState({});
    let existing;
    const manifest = join(dataPath, 'Data', 'worlds', world, 'world.json');
    try { existing = JSON.parse(await readFile(manifest, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existing && (existing.id !== world || existing.system !== config.worldSystem)) {
      throw new Error(`World ${world} does not match the configured development world.`);
    }
    // Build before Foundry opens any compendium databases.
    const started = new Date().toISOString();
    await updateState({ build: { started, at: null, ok: null } });
    const build = start(await executable([config.buildCommand[0]]), config.buildCommand.slice(1), {}, false);
    const buildCode = await new Promise((accept, reject) => {
      build.once('exit', accept);
      build.once('error', reject);
    });
    await updateState({ build: { started, at: new Date().toISOString(), ok: buildCode === 0 } });
    if (buildCode !== 0 || stopping) throw new Error('Build failed or was cancelled.');
    await linkPackage(dataPath, resolve(ROOT, config.outputDirectory), config.packageType, config.packageId);
    await mkdir(profile, { recursive: true });
    // A missing requested world leaves Foundry in setup. Always override a
    // persisted default world: an empty --world value does not clear it in v14.
    // Without IP discovery, clients that join before the external IP lookup
    // finishes no longer fail to load (Foundry 14 getInvitationLinks).
    start(launcher, [`--world=${world}`, '--noipdiscovery'], {
      FOUNDRY_WORLD: world,
    });
    await waitFor(async () => {
      try { return (await request('/')).status < 400; }
      catch { return false; }
    });
    start(chromium, [
      `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`, '--no-first-run', `${SESSION_SWITCH}=${session}`, base,
    ]);
    await waitFor(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(2000) });
        return response.ok && Boolean((await response.json()).webSocketDebuggerUrl);
      } catch { return false; }
    });
    let prompted = '';
    let created = Boolean(existing);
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
    }, 600000);
    await browserCall(debugPort, base, 'Page.navigate', { url: `${base}/join` });
    if (joinUser) await joinBrowserWorld(debugPort, base, joinUser, (check, timeout) => waitFor(check, timeout,
      `Timed out joining as ${joinUser}. The user must exist and have no password.`));
    if (config.packageType === 'module') await enableBrowserModule(debugPort, base, {
      worldId: world, worldSystem: config.worldSystem, packageId: config.packageId,
    }, (check, timeout) => waitFor(check, timeout, 'Timed out waiting for GM login and module activation.'), Boolean(joinUser));
    if (args.includes('--watch')) {
      // Piped, so each build's result reaches the state file; the output is
      // still echoed, in colour when start-dev runs in a terminal.
      const colour = process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined ? { FORCE_COLOR: '1' } : {};
      const watcher = start(await executable([config.watchCommand[0]]), config.watchCommand.slice(1), colour, true, ['inherit', 'pipe', 'pipe']);
      const tracker = buildTracker(patterns, build => updateState({ build }).catch(error => { failure = error; }));
      for (const [stream, output] of [[watcher.stdout, process.stdout], [watcher.stderr, process.stderr]]) {
        const lines = lineSplitter(tracker.line);
        stream.setEncoding('utf8');
        stream.on('data', chunk => { output.write(chunk); lines.write(chunk); });
        stream.on('end', () => { lines.end(); tracker.close(); });
      }
    }
    await updateState({ ready: true, joined: joinUser || null });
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
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    finished = true;
    await writing.catch(() => {});
    if (ownsState) await rm(statePath, { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  readFile(process.argv[2], 'utf8').then(JSON.parse).then(config => main(config))
    .then(code => { if (code) process.exitCode = code; })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
