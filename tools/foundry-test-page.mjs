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
    // Legacy ApplicationV1 windows live in a plain object keyed by app id.
    const legacyWindows = page.ui?.windows ?? {};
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
    const openedLegacy = new Set(Object.keys(legacyWindows));

    let activeSection = null;
    // What a thrown error interrupted: the suite may close its windows before the error gets here.
    // A primitive has no identity, so it is remembered only until the suite goes on: an
    // equal one thrown later is another failure.
    const thrownContexts = new WeakMap();
    let thrownPrimitive = null;
    const isObject = value => Object(value) === value;
    const contextOf = error => {
      if (isObject(error)) return thrownContexts.get(error);
      return thrownPrimitive && Object.is(thrownPrimitive.value, error) ? thrownPrimitive.context : undefined;
    };
    const remember = (error, context) => {
      if (isObject(error)) thrownContexts.set(error, context);
      else thrownPrimitive = { value: error, context };
    };
    const forgetPrimitive = () => { thrownPrimitive = null; };

    // Foundry may mount the sidebar's own token directory late. A popped-out or
    // detached one is a window like any other.
    const isSidebarDirectory = (id, app) => {
      const sidebar = page.ui?.placeables;
      return Boolean(id === 'tokens-tab' && sidebar?.element && app.options?.directory === sidebar
        && app.element?.parentElement === sidebar.element);
    };
    function failureContext(section = activeSection) {
      const applications = [];
      const add = (id, app, legacy = false) => {
        try {
          // Without the interface that is always there, such as the sidebar.
          if ((!legacy && opened.has(id) && !app.hasFrame) || isSidebarDirectory(id, app)) return;
          const groups = legacy
            ? (app._tabs ?? []).map(({ group, active }, index) => [group || String(index), active])
            : Object.entries(app.tabGroups ?? {});
          const tabs = groups.filter(([, tab]) => tab && typeof tab === 'string');
          applications.push({ id: String(id), name: app.constructor.name, tabs: Object.fromEntries(tabs) });
        } catch { /* An unreadable window must not replace the failure. */ }
      };
      for (const [id, app] of windows) add(id, app);
      for (const [id, app] of Object.entries(legacyWindows)) add(id, app, true);
      return section === null && !applications.length ? null : { section, applications };
    }
    const fail = (error, context = contextOf(error)) => {
      errors.push(text(error));
      errorContexts.push(context ?? failureContext());
    };

    const originalError = console.error;
    const allowed = allowedErrors.map(pattern => new RegExp(pattern));
    const record = (error, context) => {
      const message = text(error);
      if (!allowed.some(pattern => pattern.test(message))) fail(error, context);
    };
    console.error = (...args) => {
      record(args.map(value => value instanceof Error || value?.stack ? text(value) : String(value)).join(' '),
        args.map(contextOf).find(Boolean));
      originalError.apply(console, args);
    };
    const onError = event => record(event.error ?? event.message);
    const onRejection = event => record(event.reason);
    page.addEventListener('error', onError);
    page.addEventListener('unhandledrejection', onRejection);

    const context = {
      check(name, ok, detail) {
        forgetPrimitive();
        const failure = ok ? null : failureContext();
        checks.push({ name: String(name), ok: Boolean(ok), ...(!ok && detail !== undefined ? { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) ?? String(detail) } : {}), ...(failure && { context: failure }) });
        return Boolean(ok);
      },
      async section(name, run) {
        forgetPrimitive();
        const previous = activeSection;
        const current = activeSection = String(name);
        try { return await run(); }
        catch (error) {
          if (contextOf(error) === undefined) remember(error, failureContext(current));
          throw error;
        } finally {
          // The browser reports a rejection left floating in a later task: stay until then.
          await wait(0);
          activeSection = previous;
        }
      },
      defer(task) { tasks.push(task); },
      skip(name, reason) { skipped[name] = String(reason); },
      note(key, value) { notes[key] = value; },
      async until(condition, limit = 5000, description = String(condition)) {
        forgetPrimitive();
        const end = Date.now() + limit;
        for (;;) {
          const value = await condition();
          if (value) return value;
          if (Date.now() >= end) {
            const error = new Error(`Timed out after ${limit} ms waiting for ${description}`);
            remember(error, failureContext());
            throw error;
          }
          await wait(50);
        }
      },
    };
    const cleanup = [];
    // As long as `cleanup`: only a failed teardown task has a context.
    const cleanupContexts = [];
    const leftOver = (message, context = null) => {
      cleanup.push(message);
      cleanupContexts.push(context);
    };
    let confirmed = true;
    try {
      try { await load()(context); }
      catch (error) { fail(error); }
      // As in a section, for a rejection left floating outside one.
      await wait(0);
      activeSection = 'teardown';
      for (const task of tasks.reverse()) {
        forgetPrimitive();
        try { await task(); }
        catch (error) { leftOver(`teardown failed: ${text(error)}`, contextOf(error) ?? failureContext()); }
      }
      const remaining = () => [
        ...[...windows].filter(([id, app]) => !opened.has(id) && !isSidebarDirectory(id, app)),
        ...Object.entries(legacyWindows).filter(([id]) => !openedLegacy.has(id)),
      ];
      const end = Date.now() + 3000;
      while (remaining().length && Date.now() < end) await wait(50);
      try {
        const after = snapshot();
        for (const [id, app] of remaining()) leftOver(`open window: ${id} (${app.constructor.name})`);
        for (const [type, ids] of Object.entries(before.documents)) {
          for (const id of after.documents[type] ?? []) if (!ids.has(id)) leftOver(`added ${type}: ${id}`);
          for (const id of ids) if (!after.documents[type]?.has(id)) leftOver(`missing ${type}: ${id}`);
        }
        for (const [name, value] of Object.entries(before.values)) {
          if (after.values[name] !== value) leftOver(`changed setting: ${name}`);
        }
      } catch (error) {
        confirmed = false;
        leftOver(`the world's state could not be compared: ${error.message}`);
      }
    } finally {
      console.error = originalError;
      page.removeEventListener('error', onError);
      page.removeEventListener('unhandledrejection', onRejection);
    }
    // Sent as JSON, so a note that cannot be serialized does not lose the result.
    const result = { checks, errors, errorContexts, skipped, cleanup, cleanupContexts, confirmed };
    try { return JSON.parse(JSON.stringify({ ...result, notes })); }
    catch (error) {
      return { ...result, notes: {}, errors: [...errors, `Notes cannot be serialized: ${error.message}`], errorContexts: [...errorContexts, null] };
    }
  });
}
