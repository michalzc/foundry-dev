import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { runSuite } from './foundry-test-page.mjs';
import { browserTabs, evaluatedValue, generation, live, notRunning, readState, tabCall, TEST_USAGE } from './start-dev.mjs';

const runFile = promisify(execFile);

export function testArguments(args, settings) {
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      suite: { type: 'string', multiple: true }, timeout: { type: 'string' },
      verbose: { type: 'boolean' }, json: { type: 'boolean' }, 'fail-fast': { type: 'boolean' },
    } }));
  } catch (error) { throw new Error(`${error.message}\nUsage: ${TEST_USAGE}`, { cause: error }); }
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
  return { names, timeout, verbose: values.verbose === true, json: values.json === true, failFast: values['fail-fast'] === true };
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

function checkPatterns(patterns) {
  for (const pattern of patterns) {
    try { new RegExp(pattern); }
    catch (error) { throw new Error(`Invalid development.test.allowedErrors: ${error.message}`, { cause: error }); }
  }
  return patterns;
}

export async function gameTab({ debugPort, base }) {
  let tabs;
  try { tabs = await browserTabs(debugPort); }
  catch (error) { throw new Error(`Cannot reach Chromium on port ${debugPort}: ${error.message}`, { cause: error }); }
  const games = tabs.filter(tab => {
    const url = URL.parse(tab.url);
    return tab.type === 'page' && url?.origin === base && /^\/game\/?$/.test(url.pathname);
  });
  if (games.length !== 1) throw new Error(`Expected one Foundry tab on ${base}/game, found ${games.length}. Join the world in a single tab.`);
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
    const value = evaluatedValue(await tabCall(tab, 'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true }, { timeout, signal, onSent: () => { sent = true; } }));
    if (!value) throw new Error('The suite returned no result.');
    return value;
  } catch (error) {
    throw Object.assign(new Error(error.message, { cause: error }), { sent });
  }
}

const OMITTED = /^… \d+ more errors? (?:was|were) left out\.$/;

export function startupReport(record) {
  if (!record || typeof record !== 'object' || typeof record.complete !== 'boolean' || !Array.isArray(record.errors)) {
    return { status: 'unknown', errors: [] };
  }
  const errors = record.errors.filter(error => typeof error === 'string');
  const recorded = errors.filter(error => !OMITTED.test(error));
  const status = !record.complete ? 'incomplete' : recorded.length ? 'errors' : 'clean';
  return { status, errors };
}

function printStartup({ status, errors }) {
  if (status === 'clean') {
    console.log('Startup: clean.');
    return;
  }
  if (status === 'unknown') {
    console.error('Startup: unknown (no startup record in the state file).');
    return;
  }
  const count = errors.filter(error => !OMITTED.test(error)).length;
  const label = status === 'errors' ? String(count) : `${count} error${count === 1 ? '' : 's'}`;
  console.error(`Startup: ${status} (${label}).`);
  for (const error of errors) console.error(OMITTED.test(error) ? `  ${error}` : `  error: ${error}`);
}

function contextLine({ section, applications }) {
  const open = applications.map(({ name, tabs }) => {
    const active = Object.entries(tabs).map(([group, tab]) => `${group}=${tab}`).join(', ');
    return active ? `${name} (${active})` : name;
  });
  return `    ${[section !== null && `section: ${section}`, open.length && `open: ${open.join(', ')}`].filter(Boolean).join('; ')}`;
}

function printSuite(entry, verbose) {
  const { suite, status, checks = [], errors = [], errorContexts = [], cleanup = [], cleanupContexts = [], skipped = {}, notes = {}, error } = entry;
  const print = status === 'passed' ? console.log : console.error;
  print(`${status.toUpperCase()} ${suite}: ${checks.filter(check => check.ok).length} of ${checks.length} checks passed`);
  for (const { name, ok, detail, context } of checks) {
    if (!ok) print(`  failed: ${name}${detail === undefined ? '' : `: ${detail}`}`);
    else if (verbose) print(`  passed: ${name}`);
    if (context) print(contextLine(context));
  }
  for (const [label, texts, contexts] of [['error', errors, errorContexts], ['cleanup', cleanup, cleanupContexts]]) {
    for (const [index, text] of texts.entries()) {
      print(`  ${label}: ${text}`);
      if (contexts[index]) print(contextLine(contexts[index]));
    }
  }
  for (const [name, reason] of Object.entries(skipped)) print(`  skipped: ${name}: ${reason}`);
  if (error) print(`  ${error}`);
  if (verbose && Object.keys(notes).length) print(`  notes: ${JSON.stringify(notes, null, 2)}`);
}

// Exit codes: 0 passed, 1 failed, 2 no session runs.
export async function testSession(config, root, file, args) {
  // Read first, so a mistyped argument is still reported as JSON.
  const json = args.includes('--json');
  const report = { suites: [], startup: null };
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error('Interrupted.'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let code = 0;
  try {
    if (!config.test) throw new Error('No suites are configured. Set development.test in flake.nix.');
    const { names, timeout, verbose, failFast } = testArguments(args, config.test);
    report.suites = names.map(suite => ({ suite, status: 'not-run' }));
    const { role, collections, settings } = config.test;
    const allowedErrors = checkPatterns(config.test.allowedErrors ?? []);
    const state = await readState(file);
    if (!live(state)) {
      code = 2;
      throw new Error(notRunning(state, file));
    }
    if (state.ready !== true) throw new Error('start-dev is not ready. See start-dev status.');
    report.startup = startupReport(state.startup);
    if (!json) printStartup(report.startup);
    // runSuite also refuses a tab that is in another world than the session's.
    const allowedWorlds = config.test.allowedWorlds ?? null;
    if (allowedWorlds && !allowedWorlds.includes(state.world)) {
      throw new Error(`The session's world ${state.world} is not in development.test.allowedWorlds: ${allowedWorlds.join(', ')}.`);
    }
    const sources = new Map(await Promise.all(names.map(async name =>
      [name, await bundleSuite(config.test.esbuild, root, config.test.suites[name])])));
    for (const entry of report.suites) {
      if (!json) console.log(`Running ${entry.suite}.`);
      let result;
      try {
        result = await evaluateSuite(state, sources.get(entry.suite), {
          world: state.world, system: config.worldSystem, generation: generation(config.foundryVersion),
          module: config.packageType === 'module' ? config.packageId : null, role, collections, settings, allowedErrors, timeout,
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
          entry.errorContexts.push(null);
        }
        entry.status = entry.errors.length || entry.cleanup.length || entry.checks.some(check => !check.ok) ? 'failed' : 'passed';
        if (!confirmed) entry.error = 'Cleanup unconfirmed. Inspect the world before running it again.';
      }
      if (entry.status === 'failed') code = 1;
      if (!json) printSuite(entry, verbose);
      if (entry.error || (failFast && entry.status === 'failed')) break;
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
