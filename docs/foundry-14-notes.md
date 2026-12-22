# Foundry 14 behaviour notes

Behaviour that Foundry's sources do not make obvious, collected while building
systems. Every reference was checked against 14.371; line numbers move between
builds, so search for the name. Paths are relative to the `foundryvtt-api` link
(see [Finding things in Foundry's sources](foundry-sources.md)).

## Startup order

`Game#initialize` (`client/game.mjs:649`) runs, in order:

1. `init`. Stored world settings are already loaded, so `game.settings.get` right
   after `register` returns the saved value. Core settings and translations are not
   available: `i18n.initialize()` runs later.
2. `setupGame()`, whose `initializeDocuments()` constructs every world document and
   prepares its data.
3. `setup`, then `ready`.

Before any of this, the page awaits `PIXI.Assets.init` (at the end of
`public/scripts/foundry.mjs`). Without WebGL that throws, so `game` is never created,
on Setup pages as well.

Anything data preparation reads must be in place by the end of `init`; `setup` is
too late. World settings cannot be written before `ready`.

## Settings typed by a data field

- `set` runs `type.clean(value)` and then strict validation (`#cleanJSON`,
  `client/helpers/client-settings.mjs:340`). Cleaning silently fixes most bad input,
  such as a number outside `min`/`max`. A failure is a
  `DataModelValidationFailure`, which is not an `Error`; `asError()` converts it.
- A custom settings form has to prompt for a reload itself, with
  `foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true })`. The
  prompt's id is `reload-world-confirm`.
- `registerMenu` with `restricted: true` hides the menu from users without
  `SETTINGS_MODIFY` (`client/applications/settings/config.mjs:50`). That permission
  defaults to Assistant GM.

## Data models and migration

- `migrateData` also runs on creation input and on update changes, which are cleaned
  with `partial: true` (`client/data/client-backend.mjs:83` and `:232`). Check
  `options.partial` before reading an absent key as legacy data.
- A field instance belongs to one schema: `SchemaField` throws if a field already has
  a `parent` (`common/data/fields.mjs:938`).

## ApplicationV2

- `_onSubmitForm` (`client/applications/api/application.mjs:2159`) catches an error
  thrown by the form handler, shows and logs it, and keeps the form open. The
  handler returning normally closes a form that has `closeOnSubmit`.
- An action with `buttons: [0, 2]` runs its right-click on `auxclick`
  (`application.mjs:1892`); `contextmenu` does not reach it.
- A plain `ApplicationV2` is not rendered again when a document changes. To follow
  one, add it to `document.apps` in `_onFirstRender` and remove it in `_onClose`, as
  `DocumentSheetV2` does (`client/applications/api/document-sheet.mjs:243`).
- A `<range-picker>` clamps a typed value to its range and rounds it to its step
  (`client/applications/elements/range-picker.mjs:112`), so a form cannot submit an
  out-of-range number through one.

## Tokens

- An actor update animates `bar1` and `bar2` (`TokenDocument#_onRelatedUpdate`,
  `client/documents/token.mjs:3815`). To redraw a bar for any other reason, call
  `token.object.renderFlags.set({ refreshBars: true })`.
- The HUD's bar input calls `Actor#modifyTokenAttribute`
  (`client/documents/actor.mjs:409`). Its `modifyTokenAttribute` hook may return
  `false` to refuse the update or change the `updates` object in place; an override
  should keep both.

## Forcing dice results

A face is `minValue - 1 + Math.ceil((1 - u) * faces)`, with
`u = CONFIG.Dice.randomUniform()` (`DiceTerm#mapRandomFace`,
`client/dice/terms/dice.mjs:409`). For face `f` on a d100, set
`CONFIG.Dice.randomUniform = () => 1 - (f - 0.5) / 100`, roll, and restore the
original function.

## Active Effects

- `Actor#applyActiveEffects(phase)` (`client/documents/actor.mjs:212`) skips changes
  with an empty `key` and asks `ActiveEffect#shouldApplyChange` about the others.
  Statuses are collected separately, so overriding `shouldApplyChange` does not
  affect them.
- `ActiveEffectConfig#_onChangeForm`
  (`client/applications/sheets/active-effect-config.mjs:229`) treats every `<select>`
  whose name ends in `.type` as a change row, and throws if that row has no
  `.priority` input. Name the selects a subclass adds differently.
