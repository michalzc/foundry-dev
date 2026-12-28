# Finding things in Foundry's sources

The dev shell links Foundry's application files at `foundryvtt-api` in the
project's Git root (read-only, in the Nix store). This is where to look in
them, verified against Foundry 14.371.

| Path | What it holds |
| --- | --- |
| `client/` | The in-game client, one source file per class: applications, sheets, sidebar, canvas, documents. |
| `common/` | Code shared by client and server: data models, document schemas, constants, utils. |
| `common/packages/` | Package manifest fields and schemas: path fields, package namespaces, media and quickstart assets (`_types.mjs`, `base-*.mjs`). |
| `public/scripts/foundry.mjs` | The whole client bundled (`client/` and `common/`), plus the **Setup screen**, which exists only here (`Setup`, `SetupPackages`, `SetupMenu`, `SetupSidebar`, `SetupUpdate`…). About 220k lines: search it, don't read it. |
| `public/lang/en.json` | Every UI string, as nested JSON. |
| `templates/` | The Handlebars templates, by area; `templates/setup/` holds the Setup screen's. |
| `dist/` | The server, minified: packages, the installer, the setup and game views. |

## Searching

- **By class or method name** for behaviour. Private methods keep their names in
  the bundle, so `#setContextMenuItems` or `#toggleLock` finds the Setup screen's
  package context menu in `public/scripts/foundry.mjs`. Search `client/` first;
  fall back to the bundle when the class isn't there.
- **By on-screen text** for UI wording. Find the text in `public/lang/en.json`,
  build its dotted key from the nesting, then search the code for that key.
  Many strings are templates: "Lock Module" on screen is
  `"PACKAGE": { "Lock": "Lock {type}" }`, so search for a fragment of the text
  ("Lock {"), not the whole of it, and then for `PACKAGE.Lock`.
