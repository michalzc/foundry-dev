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

## Creating and deleting documents

Checked in the 14.371 sources. Also seen in a live world: keeping the `_id`, hooks that
prevent a creation or a deletion, and asking the server for an id missing from the
collection. A document that fails validation at load was not tried live.

- With `keepId: true` in the operation, the server keeps the `_id` in the creation data,
  and throws if the collection already has it. Otherwise it generates one
  (`dist/database/backend/server-backend.mjs`, search for `keepId`). So the id of a
  document can be known before it is created.
- `create` resolves to `undefined`, without an error, when a `preCreate` hook or
  `_preCreate` prevents it (`client/data/client-backend.mjs:76`). A prevented deletion
  is silent too (`:389`).
- A world document that fails validation at load is not in its collection: `has` and
  `keys` leave it out, and only `invalidDocumentIds` lists it
  (`client/documents/abstract/document-collection.mjs:63`). It can still be deleted by id
  (`client/data/client-backend.mjs:403`).
- So an id that is missing from a collection may still be in the database. To ask the
  server, use `documentClass.database.get(documentClass, { query: { _id: id } })`
  (`common/abstract/backend.mjs:34`); with `index: true` it returns plain data and
  constructs no documents (`client/data/client-backend.mjs:37`).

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

## Unlinked tokens

- The server stores no `delta` for an unlinked token whose name matches its actor
  until its actor is first written to; a token with a name of its own gets a stored
  delta at creation (`TokenDocument#_preCreate`, `client/documents/token.mjs:1649`).
  Embedded writes on a synthetic token actor are translated to its `ActorDelta`
  (`client/data/client-backend.mjs:758-775`).
- While the stored `delta` is `null` (a fresh token), one embedded create (for
  example a single ActiveEffect or Item) stores the delta, but creating two or more
  in one call is logged by the server as created and not stored: clients show them
  until the next reload, after which they are gone. Once the delta exists (a token
  named differently, or after a first single write), single and batch creates
  persist. Reproduced live in `oq-dev` on 14.371 (2026-12-28, headless GM Chromium)
  for ActiveEffects and Items on fresh and initialized unlinked tokens, before and
  after reload. The Apply effect dialog consequence reported in OQ-59 was not
  reproduced separately.
- After a page load, an operation on the effects of an item that the token's delta
  holds is lost on that client at the next write to the token's actor. The server's
  data stays right, so another reload repairs it, but anything computed in between
  uses the reverted effect. `BaseActorDelta.applyDelta`
  (`common/documents/actor-delta.mjs:92-108`) builds the synthetic actor from a copy
  of the delta, so the item's `_source` is not its entry in
  `token.delta._source.items`, and the operation changes only the item's.
  `ActorDelta#_handleDeltaCollectionUpdates`
  (`client/documents/actor-delta.mjs:170-178`) leaves an item the delta already
  manages alone, and every write to the actor rebuilds it from the delta
  (`common/documents/token.mjs:1046`). An operation on the item itself links the two
  (`client/data/client-backend.mjs:333`); linked actors, items created since the load
  and items still inherited from the base actor are not affected. Workaround: when
  the direct parent is an `Item` that `token.delta.items` manages, call
  `token.delta.items.set(item.id, item)` in the actor's
  `_pre{Create,Update,Delete}DescendantDocuments`, which run on every client.
  Reproduced, and the workaround checked, live in `oq-dev` on 14.371 (2026-12-29).

## Status effects

Checked in the 14.371 sources; the behaviour below was not re-exercised in a live
world for this note (OpenQuest's OQ-58 and OQ-59 record earlier live checks).

- `CONFIG.statusEffects` is a `Proxy` over an array (`client/config.mjs:1690`) that
  also answers by status `id`. Setting `length` or assigning by index keeps the `id`
  keys in step (`client/config.mjs:1692-1708`). Assigning `CONFIG.statusEffects` is
  marked deprecated since v14 (`client/client.mjs:29-39`); replace the list in
  place with `CONFIG.statusEffects.length = 0` and `push(...)`.
- A fixed `_id` on an entry makes `Actor#toggleStatusEffect`
  (`client/documents/actor.mjs:547-556`) find and remove only the effect with that
  ID; without `_id`, it matches every effect whose only status is that ID
  (`client/documents/actor.mjs:558-563`). The token HUD marks the entry active only
  for that ID's effect (`client/applications/hud/token-hud.mjs:125-135`), and
  `ActiveEffect.fromStatusEffect` copies `_id` into the created effect and throws
  when implicit statuses have none (`client/documents/active-effect.mjs:127-135`).
  Synthetic token actors see the same effects collection: `ActorDelta#applyDelta`
  merges the delta's embedded collections over the base actor's
  (`common/documents/actor-delta.mjs:98-144`).
- `ActiveEffect.fromStatusEffect` localizes only the entry's `name`
  (`client/documents/active-effect.mjs:131`). The token HUD sorts entries by
  `order`, then by localized label (`client/applications/hud/token-hud.mjs:119`).
- `ActiveEffect#active` already excludes expired effects: `isSuppressed` returns
  `!!(this.system.isSuppressed ?? this.duration.expired)` and `active` requires not
  disabled and not suppressed (`client/documents/active-effect.mjs:191-210`); a
  system data model's own `isSuppressed` takes precedence. Expiry is the stored
  `duration.expired` field (`common/documents/active-effect.mjs:67`): on the active
  GM, `ActiveEffectRegistry#refresh` updates durations and, when the remaining
  duration is reached and the expiry event matches, stores `duration.expired = true`
  under the default `CONFIG.ActiveEffect.expiryAction = "update"`
  (`client/helpers/active-effect-registry.mjs:132-165`, `client/config.mjs:2059`),
  leaving the effect stored but inactive. Non-temporary effects clear the flag
  (`client/documents/active-effect.mjs:332`) and a time-based effect with time
  remaining clears it too (`:377`). Reload prepares data and calls
  `ActiveEffectRegistry#_initialize` (`client/game.mjs:916-925`), which only updates
  durations (`client/helpers/active-effect-registry.mjs:29-39`); it does not run
  expiry actions.
- Removing `BLIND` or `INVISIBLE` from `CONFIG.specialStatusEffects`
  (`client/config.mjs:1919`) is tolerated: vision and detection code calls
  `hasStatusEffect(undefined)`, and no actor's statuses set contains it
  (`client/documents/token.mjs:590`, `client/canvas/perception/detection-mode.mjs:115,123`,
  `client/canvas/placeables/token.mjs:962`).
- The combat tracker's defeated toggle updates the combatant's `defeated` flag, then
  calls `actor.toggleStatusEffect(DEFEATED, {overlay: true, active})`
  (`client/applications/sidebar/tabs/combat-tracker.mjs:667-671`). With a fixed
  `_id`, unmarking deletes only the standalone marker; `Combatant#isDefeated` still
  checks `actor.statuses.has(DEFEATED)` (`client/documents/combatant.mjs:125-127`),
  so another effect carrying Dead keeps the combatant defeated.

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
- An item's effects are readable, from their source, in the owning actor's
  `prepareBaseData`: `ClientDocument#_initialize` initializes the whole document,
  embedded collections included, before it calls `_safePrepareData`
  (`client/documents/abstract/client-document.mjs:60-67`), and documents in a
  collection still being initialized do not prepare themselves (`:63`). The items'
  own prepared data does not exist yet at that point, so read `item._source`.
- Creating, updating or deleting an effect on an item resets the owning actor on
  every client: `Actor#_on{Create,Update,Delete}DescendantDocuments` call
  `this.reset()` when the direct parent is an `Item`
  (`client/documents/actor.mjs:718-761`), then re-render its sheets. The matching
  `_pre…DescendantDocuments` methods run on the actor before the change, with the
  item as `parent` (`client/data/client-backend.mjs:155,319,445`).
- A copy of an item has the same effect IDs as the original, also on the same actor:
  `keepEmbeddedIds` defaults to `true` (`common/abstract/_types.mjs:121`). Tell
  effects of one actor apart by item ID and effect ID together. Checked live in
  `oq-dev` on 14.371 (2026-12-29).
