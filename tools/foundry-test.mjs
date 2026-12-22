import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { runSuite } from './foundry-test-page.mjs';
import { generation, live, readState, tabCall } from './start-dev.mjs';

const runFile = promisify(execFile);
const USAGE = 'Usage: start-dev test [--suite=<name>]... [--timeout=<ms>] [--verbose | --json]';

export function testArguments(args, settings) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      suite: { type: 'string', multiple: true }, timeout: { type: 'string' },
      verbose: { type: 'boolean' }, json: { type: 'boolean' },
    } }));
  } catch (error) { throw new Error(`${error.message}\n${USAGE}`, { cause: error }); }
  const names = [...new Set(values.suite ?? settings.default)];
  for (const name of names) {
    if (!Object.hasOwn(settings.suites, name)) {
      throw new Error(`Unknown suite: ${name}. Configured suites: ${Object.keys(settings.suites).join(', ')}.`);
    }
  }
  const timeout = Number(values.timeout ?? settings.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 3600000) {
    throw new Error('--timeout must be 1 to 3600000 milliseconds.');
  }
  return { names, timeout, verbose: values.verbose === true, json: values.json === true };
}

// Bundles a suite and its imports in memory, as the body of a function that
// returns the suite's default export.
export async function bundleSuite(esbuild, root, path) {
  try {
    const { stdout } = await runFile(esbuild, [
      '--bundle', '--format=iife', '--global-name=foundryDevSuite', '--platform=browser', '--target=esnext',
      '--log-level=warning', '--color=false', resolve(root, path),
    ], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    return `${stdout}\nif (typeof foundryDevSuite.default !== 'function') throw new Error('The suite has no default export function.');\nreturn foundryDevSuite.default;`;
  } catch (error) {
    throw new Error(`Cannot bundle ${path}: ${(error.stderr || error.message).trim()}`, { cause: error });
  }
}

export async function gameTab({ debugPort, base }) {
  let tabs;
  try {
    const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(5000) });
    tabs = await response.json();
  } catch (error) { throw new Error(`Cannot reach Chromium on port ${debugPort}: ${error.message}`, { cause: error }); }
  const games = tabs.filter(tab => {
    const url = URL.parse(tab.url);
    return tab.type === 'page' && url?.origin === base && /^\/game\/?$/.test(url.pathname);
  });
  if (games.length !== 1) throw new Error(`Expected one Foundry tab on ${base}/game, found ${games.length}. Join the world as GM in a single tab.`);
  return games[0];
}

const UNCONFIRMED = 'Cleanup unconfirmed: the suite may still be running in the tab. Inspect the world before running it again.';

async function evaluateSuite(state, source, options, signal) {
  signal.throwIfAborted();
  const tab = await gameTab(state);
  signal.throwIfAborted();
  const { timeout, ...page } = options;
  const expression = `(${runSuite.toString()})(${JSON.stringify(page)}, window, () => {\n${source}\n})`;
  let sent = false;
  try {
    const { exceptionDetails, result } = await tabCall(tab, 'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true }, { timeout, signal, onSent: () => { sent = true; } });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    if (!result?.value) throw new Error('The suite returned no result.');
    return result.value;
  } catch (error) {
    throw Object.assign(new Error(error.message, { cause: error }), { sent });
  }
}

function printSuite(entry, verbose) {
  const { suite, status, checks = [], errors = [], cleanup = [], skipped = {}, notes = {}, error } = entry;
  const print = status === 'passed' ? console.log : console.error;
  print(`${status.toUpperCase()} ${suite}: ${checks.filter(check => check.ok).length} of ${checks.length} checks passed`);
  for (const { name, ok, detail } of checks) {
    if (!ok) print(`  failed: ${name}${detail === undefined ? '' : `: ${detail}`}`);
    else if (verbose) print(`  passed: ${name}`);
  }
  for (const text of errors) print(`  error: ${text}`);
  for (const text of cleanup) print(`  cleanup: ${text}`);
  for (const [name, reason] of Object.entries(skipped)) print(`  skipped: ${name}: ${reason}`);
  if (error) print(`  ${error}`);
  if (verbose && Object.keys(notes).length) print(`  notes: ${JSON.stringify(notes, null, 2)}`);
}

// Exit codes: 0 passed, 1 failed, 2 no session runs.
export async function testSession(config, root, file, args) {
  // Read first, so a mistyped argument is still reported as JSON.
  const json = args.includes('--json');
  const report = { suites: [] };
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error('Interrupted.'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let code = 0;
  try {
    if (!config.test) throw new Error('No suites are configured. Set development.test in flake.nix.');
    const { names, timeout, verbose } = testArguments(args, config.test);
    report.suites = names.map(suite => ({ suite, status: 'not-run' }));
    const state = await readState(file);
    if (!live(state)) {
      code = 2;
      throw new Error(state ? `Stale state file: process ${state.pid} is not running.` : `start-dev is not running: ${file} does not exist.`);
    }
    if (state.ready !== true) throw new Error('start-dev is not ready. See start-dev status.');
    const sources = new Map(await Promise.all(names.map(async name =>
      [name, await bundleSuite(config.test.esbuild, root, config.test.suites[name])])));
    for (const entry of report.suites) {
      if (!json) console.log(`Running ${entry.suite}.`);
      let result;
      try {
        result = await evaluateSuite(state, sources.get(entry.suite), {
          world: state.world, system: config.worldSystem, generation: generation(config.foundryVersion),
          module: config.packageType === 'module' ? config.packageId : null, settings: config.test.settings, timeout,
        }, controller.signal);
      } catch (error) {
        if (!error.sent) throw error;
        Object.assign(entry, { status: 'failed', error: `${error.message} ${UNCONFIRMED}` });
      }
      if (result?.refused) throw new Error(result.refused);
      if (result) {
        const { confirmed, ...details } = result;
        Object.assign(entry, details);
        if (!details.checks.length && !Object.keys(details.skipped).length && !details.errors.length) {
          entry.errors.push('The suite recorded no checks.');
        }
        entry.status = entry.errors.length || entry.cleanup.length || entry.checks.some(check => !check.ok) ? 'failed' : 'passed';
        if (!confirmed) entry.error = 'Cleanup unconfirmed. Inspect the world before running it again.';
      }
      if (entry.status === 'failed') code = 1;
      if (!json) printSuite(entry, verbose);
      if (entry.error) break;
    }
  } catch (error) {
    code ||= 1;
    const started = report.suites.some(entry => entry.status !== 'not-run');
    report.error = `${error.message}${started ? '' : '\nNo suite was run.'}`;
    if (!json) console.error(report.error);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  if (json) console.log(JSON.stringify(report));
  return code;
}
