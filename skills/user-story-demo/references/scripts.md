# Phase 3: write scripts

Goal: `run.mjs --lint` exits 0 and every script has a run record (a scratch record is enough) that reached its last check. Selectors come from the UI code and the live page: open the running target and look before writing locators.

## Steps

1. Copy `templates/story-script.mjs` to `<release>/scripts/us-NN-<slug>.mjs` per story.
2. Fill `story` from the story file: one `expectations` entry per Expected line, `text` verbatim, `label` short (the badge text).
3. Write `run(d)`: `d.goto` then `d.titleCard()` first, then one `d.step` per story step and one `d.check('E<n>', ...)` per Expected line, exactly one each.
4. Put seed needs into the adapter's profiles or into `prepare(env)`.
5. Run each script with `node <demos dir>/_toolkit/run.mjs us-NN --no-video` until it passes; `--lint` covers all.

## Script contract

An ES module with steps and checks only; everything it needs comes from `d` and `d.page` (a script cannot import `playwright`: it cannot resolve the toolkit's `node_modules`).

| Export | Required | Shape |
|---|---|---|
| `story` | yes | `{ id, title, profile, video, expectations, variant?, appliesToAll?, loggedOut?, user?, users?, viewport? }` |
| `run(d)` | yes | `async (d) => void`; throwing marks a failed step |
| `prepare(env)` | no | `async (env) => object \| void`; seeding after `reset`, before recording; a returned object merges into `env.state` and `d.state` |

`story.id` is `US-NN` and matches the file name; `video` is `us-NN-<slug>.mp4`; `profile` is a key of `config.profiles`; `variant` is required when the config declares variants. `expectations` is `[{ id: 'E1', label, text }]`. `appliesToAll: true` goes with a story the story file labels "All …" variants; it still records on `variant`, and the title card says `<variantLabel>: all`. `loggedOut: true` records as a visitor. `user` is a key of `config.users` (default `config.defaultUser`); `users` lists further users to log in first, for `d.switchUser`. `viewport: { width, height }` sets a narrower size, for example a phone; the overlay adapts below 640 px.

## The Demo object `d`

Defaults come from `config.pacing`.

| Member | Behaviour |
|---|---|
| `d.page`, `d.t`, `d.config`, `d.state` | The recorded page (only the first page is recorded); assertion helpers; the loaded config; what `reset` and `prepare` returned |
| `d.base`, `d.url(path)` | Base URL; absolute URL from a path |
| `goto(path, {settle=true})` | Navigate, wait for load, arm the overlay, settle |
| `titleCard(ms=2200)` | Title card over the current screen; everything recorded before it is trimmed from the MP4 |
| `step(n, text, ms=700)` | Caption "Step n · text" (resets the caption to the bottom unless `captionTop(true)` was called) |
| `caption(text, ms=600)`, `captionTop(on)` | Free caption; pin captions to the top (true) or the bottom (false) |
| `moveTo(locator, {dx,dy})` | Scroll into view, glide the cursor, park the real mouse |
| `click(locator, {pauseAfter=600, ...opts})` | `moveTo`, ripple, click; `opts` go to Playwright (for example `force`) |
| `clickAndLoad(locator, {pauseAfter=600})` | As `click`, then waits for a main-frame navigation and the load state, arms the overlay, settles |
| `type(locator, text, {delay=45, clear=false, pauseAfter=500})` | Click into the field, type with a visible per-character delay |
| `select(locator, option, {pauseAfter=700})` | Cursor to a native select, then `selectOption` |
| `upload(locator, files, {pauseAfter=600})` | Cursor and ripple to the file control, then `setInputFiles`; relative paths resolve against `scripts/fixtures/` |
| `highlight(locator, ms=1500, {point=false})` | Outline an element; `point` moves the cursor first |
| `settle(extra=300, {present=[]})` | Wait until no visible element matches `ready.busy` and every `present` selector exists (15 s, then warn and go on), then wait `extra` ms |
| `switchUser(user, {to})` | Inside one video: clear cookies and storage, load that user's saved login, reload `to` (default the current URL). The user must be in `story.user` or `story.users` |
| `pause(ms)`, `runJobs()` | Sleep; call `config.runJobs(env)` (async; an error when the config has none) |
| `readDownload(download, {encoding})` | The bytes of a download, fetched through `config.readRemoteFile` for a remote browser (text by default, `{ encoding: null }` for a Buffer) |
| `check(id, fn)` | One expectation: runs `fn(t)`; pass shows a green badge, fail a red badge and the story continues; an unknown id throws |
| `overlay(name, ...args)`, `endCard(ms=2400)` | Low-level overlay call; after `run` the recorder holds the last screen for `pacing.holdMs` (1500), then calls `endCard` |

`t` helpers poll every 200 ms for 8000 ms (`pacing.checkTimeoutMs`), then throw `<what>: expected <x>, got <y>`:

| Helper | Meaning |
|---|---|
| `t.text(what, locator, expected, {mode='exact'\|'startsWith'\|'contains', timeout})` | Visible text of the first match, whitespace collapsed; `expected` may be a RegExp |
| `t.value`, `t.count`, `t.attr`, `t.visible` | Input value, match count, attribute, first match visible |
| `t.poll(what, get, ok, {timeout, expected})` | Any value the helpers above do not cover: polls `get()` until `ok(value)` holds and returns that value; `expected` describes it in the error |
| `t.equal(what, actual, expected)`, `t.ok(what, cond, detail?)` | No polling |

## Rules and pitfalls

- Navigate by clicking, as a person would; `d.goto` reaches the starting screen and serves steps that say "Open <page>".
- End on the outcome: finish with `d.highlight(<proof>, 2500)` so a viewer can read it before the end card.
- A check asserts the Expected line's facts. Keep it exactly as strict as the line: never loosen it, skip it, or wrap it in a catch to avoid a failure.
- Never use a synchronous child process or other long synchronous call in a script, `prepare` or helper: it freezes the video and lint fails it. Use `d.runJobs()` or `exec()` from `_toolkit/adapter-kit.mjs`.
- Background work: start `d.runJobs()` without awaiting, then await it before checking. Background jobs often do not run on their own on a local target; anything depending on them (counts, "updating" states) is triggered through `runJobs`.
- Captions: the `d.step(n, text)` text is the story's step n, shortened only by dropping filler words; every quoted name stays (`--lint` warns when one is missing). At most about 65 characters (they do not wrap at desktop width).
- Toasts collide with captions: call `d.captionTop(true)` before showing or clicking a bottom toast.
- A save with no change often sends no request: change something first.
- Playwright refuses to click disabled controls: use `d.click(locator, { force: true })` for locked options.
- Inline errors on blur shift the layout: blur the field before clicking the next control.
- Native `<select>` popups are not drawn in the video: use `d.select`.
- In-app navigation with no page load needs `d.click`; `d.clickAndLoad` waits for a page load that never comes.
- A locator inside an iframe gives a bounding box relative to the main viewport, so `d.click` and `d.highlight` work unchanged.
- A new browser tab is not recorded: a step that opens one fails with a message that says so. Keep the flow in `d.page`.
- Narrow screens: set `story.viewport` (for example `{ width: 390, height: 844 }`).
- Re-entering this phase: edit existing scripts only for a reason in the story; ask before replacing a script the user edited.
