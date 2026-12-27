// Serialized into the Foundry tab: keep every dependency inside the function or
// in its arguments. `page` is the window, `load` returns the suite's function.
export async function runSuite(options, page, load) {
  const { world, system, generation, module, settings, role = 'gm', collections = null, allowedErrors = [] } = options;
  const { game, foundry, document, console } = page;
  const wrong = [
    [game?.ready === true, 'the game is not ready'],
    [game?.world?.id === world, `the world is ${game?.world?.id}, not ${world}`],
    [game?.system?.id === system, `the system is ${game?.system?.id}, not ${system}`],
    [game?.release?.generation === generation, `Foundry's generation is ${game?.release?.generation}, not ${generation}`],
    [game?.user && game.user.isGM === (role === 'gm'), `the user is ${role === 'gm' ? 'not a GM' : 'a GM, not a player'}`],
    [!module || game?.modules?.get(module)?.active === true, `the module ${module} is not active`],
  ].find(([ok]) => !ok);
  if (wrong) return { refused: `Wrong session: ${wrong[1]}.` };

  const text = error => String(error?.stack || error?.message || error).slice(0, 2000);
  const wait = ms => new Promise(accept => page.setTimeout(accept, ms));

  return page.navigator.locks.request('foundry-dev-test', { ifAvailable: true }, async lock => {
    if (!lock) return { refused: 'Another suite is still running in the Foundry tab. Wait for it to finish.' };
    const windows = foundry.applications.instances;
    function snapshot() {
      const values = {};
      const documents = {};
      // By default without settings and fog: restoring a setting that was never saved
      // leaves its document behind, and the canvas saves fog by itself.
      for (const collection of game.collections) {
        documents[collection.documentName] = new Set(collection.keys());
      }
      documents.Token = new Set([...game.scenes].flatMap(scene => Array.from(scene.tokens.keys(), id => `${scene.id}/${id}`)));
      const names = collections ?? Object.keys(documents).filter(name => !['Setting', 'FogExploration'].includes(name));
      const compared = {};
      for (const name of names) {
        if (!Object.hasOwn(documents, name)) throw new Error(`unknown collection ${name}. Known: ${Object.keys(documents).join(', ')}`);
        compared[name] = documents[name];
      }
      for (const name of settings) {
        const dot = name.indexOf('.');
        values[name] = JSON.stringify(game.settings.get(name.slice(0, dot), name.slice(dot + 1)));
      }
      return { documents: compared, values };
    }

    const errors = [];
    const errorContexts = [];
    const checks = [];
    const skipped = {};
    const notes = {};
    const tasks = [];
    let before;
    try { before = snapshot(); }
    catch (error) { return { refused: `Cannot record the world's state: ${error.message}` }; }
    const opened = new Set(windows.keys());

    let activeSection = null;
    // What a thrown error interrupted: the suite may close its windows before the error gets here.
    const thrownContexts = new Map();
    function failureContext(section = activeSection) {
      const applications = [];
      for (const [id, app] of windows) {
        try {
          // Without the interface that is always there, such as the sidebar.
          if (opened.has(id) && !app.hasFrame) continue;
          const tabs = Object.entries(app.tabGroups ?? {}).filter(([, tab]) => tab && typeof tab === 'string');
          applications.push({ id: String(id), name: app.constructor.name, tabs: Object.fromEntries(tabs) });
        } catch { /* An unreadable window must not replace the failure. */ }
      }
      return section === null && !applications.length ? null : { section, applications };
    }
    const fail = error => {
      errors.push(text(error));
      errorContexts.push(thrownContexts.get(error) ?? failureContext());
    };

    const originalError = console.error;
    const allowed = allowedErrors.map(pattern => new RegExp(pattern));
    const record = error => {
      const message = text(error);
      if (!allowed.some(pattern => pattern.test(message))) fail(error);
    };
    console.error = (...args) => {
      record(args.map(value => value instanceof Error || value?.stack ? text(value) : String(value)).join(' '));
      originalError.apply(console, args);
    };
    const onError = event => record(event.error ?? event.message);
    const onRejection = event => record(event.reason);
    page.addEventListener('error', onError);
    page.addEventListener('unhandledrejection', onRejection);

    const context = {
      check(name, ok, detail) {
        const failure = ok ? null : failureContext();
        checks.push({ name: String(name), ok: Boolean(ok), ...(!ok && detail !== undefined ? { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) ?? String(detail) } : {}), ...(failure && { context: failure }) });
        return Boolean(ok);
      },
      async section(name, run) {
        const previous = activeSection;
        const current = activeSection = String(name);
        try { return await run(); }
        catch (error) {
          if (!thrownContexts.has(error)) thrownContexts.set(error, failureContext(current));
          throw error;
        } finally { activeSection = previous; }
      },
      defer(task) { tasks.push(task); },
      skip(name, reason) { skipped[name] = String(reason); },
      note(key, value) { notes[key] = value; },
      async until(condition, limit = 5000, description = String(condition)) {
        const end = Date.now() + limit;
        for (;;) {
          const value = await condition();
          if (value) return value;
          if (Date.now() >= end) {
            const error = new Error(`Timed out after ${limit} ms waiting for ${description}`);
            thrownContexts.set(error, failureContext());
            throw error;
          }
          await wait(50);
        }
      },
    };
    const cleanup = [];
    let confirmed = true;
    try {
      try { await load()(context); }
      catch (error) { fail(error); }
      activeSection = 'teardown';
      for (const task of tasks.reverse()) {
        try { await task(); }
        catch (error) { cleanup.push(`teardown failed: ${text(error)}`); }
      }
      // Foundry may mount the sidebar's own token directory late; a popped-out or
      // detached one is still reported.
      const remaining = () => [...windows].filter(([id, app]) => {
        if (opened.has(id)) return false;
        const sidebar = page.ui?.placeables;
        return !(id === 'tokens-tab' && sidebar?.element && app.options?.directory === sidebar
          && app.element?.parentElement === sidebar.element);
      });
      const end = Date.now() + 3000;
      while (remaining().length && Date.now() < end) await wait(50);
      try {
        const after = snapshot();
        for (const [id, app] of remaining()) cleanup.push(`open window: ${id} (${app.constructor.name})`);
        for (const [type, ids] of Object.entries(before.documents)) {
          for (const id of after.documents[type] ?? []) if (!ids.has(id)) cleanup.push(`added ${type}: ${id}`);
          for (const id of ids) if (!after.documents[type]?.has(id)) cleanup.push(`missing ${type}: ${id}`);
        }
        for (const [name, value] of Object.entries(before.values)) {
          if (after.values[name] !== value) cleanup.push(`changed setting: ${name}`);
        }
      } catch (error) {
        confirmed = false;
        cleanup.push(`the world's state could not be compared: ${error.message}`);
      }
    } finally {
      console.error = originalError;
      page.removeEventListener('error', onError);
      page.removeEventListener('unhandledrejection', onRejection);
    }
    // Sent as JSON, so a note that cannot be serialized does not lose the result.
    const result = { checks, errors, errorContexts, skipped, cleanup, confirmed };
    try { return JSON.parse(JSON.stringify({ ...result, notes })); }
    catch (error) { return { ...result, notes: {}, errors: [...errors, `Notes cannot be serialized: ${error.message}`] }; }
  });
}
