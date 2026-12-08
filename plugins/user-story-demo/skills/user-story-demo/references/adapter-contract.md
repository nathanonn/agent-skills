# Adapter contract: `demo.config.mjs`

One ES module at `<demos dir>/demo.config.mjs`, shared by all releases (the release label is not in it). It default-exports a plain object or an async function returning one. Project code lives in `<demos dir>/adapter/` and is imported by the config; `_toolkit/` holds none, so a toolkit upgrade loses nothing. The toolkit validates the module at load and prints one message per problem, naming the field, before touching the target; an unknown top-level field warns (typo guard).

## Fields

| Field | Req | Type / signature | Default | Notes |
|---|---|---|---|---|
| `product` | yes | string | none | Name on the title card and index |
| `baseUrl` | yes | string | none | Env `BASE_URL` overrides it, and the override is safety-checked. The single target identity |
| `targets` | yes | `{ disposable: true, urls: string[], allowNavigate?: string[] }` | none | `urls`: origins (optional path prefix) the target lives on. `allowNavigate`: extra origins a flow may pass through (single sign-on, payment pages). Navigating anywhere else fails the story with exit 2 |
| `cdpUrl` | no | string | unset | Env `CDP_URL` overrides; set: connect over CDP, unset: launch Chromium locally |
| `browser` | no | `{ ignoreHTTPSErrors, bypassCSP, locale, timezoneId, colorScheme, reducedMotion, headless, launchArgs }` | `false, true, browser default, browser default, 'light', 'no-preference', true, []` | Applied to the login and recorded contexts. `bypassCSP` is on because the overlay injects inline style. `headless` and `launchArgs` apply to a local launch only |
| `users` | yes | `{ [name]: { role?, ...private } }` | none | At least one; extra keys are private to `login` |
| `defaultUser` | no | string | first key | |
| `profiles` | yes | `{ [name]: { description } }` | none | At least one |
| `variants` | no | `{ [name]: { label } }` | none | Omit when the project has none |
| `defaultVariant` | no | string | first key of `variants` | Passed as `env.defaultVariant` to `restore` and `--check` |
| `variantLabel` | no | string | `"Variant"` | The word shown in stories and cards ("Plan", "Role") |
| `resetNotes` | no | string | none | Plain-English list of what `reset` deletes, shown before the first reset |
| `login` | yes unless every story is `loggedOut` | `async (context, user, env) => void \| { initScript? }` | none | `context` is a fresh, unrecorded browser context; on return it must be authenticated. The toolkit saves its storage state per user. Session storage is not in a saved state: return `initScript` (JS text injected into the recorded context before each page) for an app that logs in through it |
| `reset` | yes | `async (profile, variant, env) => object \| void` | none | Bring the target to the profile in the variant (`variant` is `undefined` with no variants). Runs before every story. A returned JSON-safe object becomes `env.state` and `d.state` |
| `restore` | no | `async (env) => void` | no-op | After every story, pass or fail |
| `versions` | no | `async (env) => { [label]: string }` | `{}` | App-stack versions for the index; the toolkit adds browser and Playwright. Runs once per run, on a reset site: after the first story's `reset`, before its `prepare` |
| `runJobs` | no | `async (env) => void` | none | Run due background jobs; powers `d.runJobs()` |
| `ready` | no | `{ busy?, settleMs?, timeoutMs? }` | `{ busy: ['[aria-busy="true"]'], settleMs: 300, timeoutMs: 15000 }` | `busy`: selectors that must match no visible element before `settle()` returns |
| `viewport` | no | `{ width, height }` | 1280×800 | |
| `encode` | no | `{ fps, crf, preset, tune, gop }` | `15, 30, 'slow', 'animation', 150` | |
| `pacing` | no | `{ typeDelayMs, titleCardMs, stepMs, clickPauseMs, holdMs, endCardMs, checkTimeoutMs }` | `45, 2200, 700, 600, 1500, 2400, 8000` | Feeds the `d.*` defaults. `holdMs`: the last screen stays this long before the end card (not after a failed step) |
| `output` | no | `{ videoDir }` | `'videos'` (relative to the release folder) | Env `VIDEO_DIR` wins |
| `budgets` | no | `{ storyMB, releaseMB }` | `3, 60` | Warnings only |
| `readRemoteFile` | no | `async (remotePath, env) => Buffer` | none | Fetch a download's bytes from a browser on another machine (see `record.md`) |
| `pageCss` | no | string | none | CSS added to every recorded page at document start (top frame), logged in or not: hide dev-only toolbars or notices here, not in scripts |
| `initScript` | no | string | none | JS text run in every page and frame of the recorded context before the page's own scripts, logged in or not (check `window.top === window` for the top frame only) |
| `extra` | no | object | `{}` | Adapter-private; scripts read `d.config.extra` |

## The `env` object

Every hook and `prepare` receives `env`: `{ baseUrl, release, product, config, state, defaultVariant, log(msg), exec(cmd, args, opts), lastJsonLine(text), assertTarget() }`.

- `env.exec` is the non-blocking process wrapper from `_toolkit/adapter-kit.mjs` (also importable as `exec`, `lastJsonLine`). It resolves `{ code, stdout, stderr }`, rejects on a non-zero exit unless `opts.allowFail`, runs in the config file's folder by default, and sets `BASE_URL=<env.baseUrl>` in the child's environment so a reset script can verify its own target. Other options: `cwd`, `env`, `input`, `timeoutMs`, `echo`.
- `env.lastJsonLine(text)` returns the parsed last line that starts with `{`, or `null`: a reset script prints its state as one JSON line.
- `env.assertTarget()` throws unless `env.baseUrl` is on the disposable list.

## Rules

- Every adapter function is async and never blocks the event loop; `reset`, `restore` and `versions` run outside recording, `runJobs` inside it.
- A function throws a plain `Error`; the toolkit prints `adapter.<fn>: <message>` and exits 2, except `versions` (a warning) and `runJobs` (a failed step, exit 1).
- Every hook that changes target data (`reset`, `restore`, `prepare`) calls `env.assertTarget()` or checks `BASE_URL` before acting, and never reads production or developer data. Where the app can report its own public URL, have the reset compare it with `BASE_URL` so a mis-pointed command cannot act on another instance.
- Seeded demo users share a known throwaway password set inside the adapter. It is never a real credential and never printed in logs or the index.
- Log in through the real form in the unrecorded context; a direct request is an optimisation only.
- A routine the app runs on the first request after a reset (migrations, one-time upgrades) fires during seeding and login; to show it in a video, hold it behind a flag the adapter releases on the first recorded screen load.
- A login kept in session storage is missing from a saved state: return `initScript` from `login`.

## Example

```js
// <demos dir>/demo.config.mjs: a small app with a login form, a reset script and two plans.
import { exec, lastJsonLine } from './_toolkit/adapter-kit.mjs';

export default {
  product: 'Acme Notes',
  baseUrl: 'http://localhost:3100',
  targets: { disposable: true, urls: ['http://localhost:3100'] },
  users: { owner: { role: 'Team owner' }, guest: { role: 'Guest' } },
  profiles: {
    fresh: { description: 'Empty workspace, onboarding not done.' },
    demo: { description: 'Workspace "Studio North" with 12 notes.' },
  },
  variants: { free: { label: 'Free' }, pro: { label: 'Pro' } },
  variantLabel: 'Plan',
  resetNotes: 'Deletes every note, user and setting in the demo app.',
  async login(context, user, env) {
    const page = await context.newPage();
    await page.goto(`${env.baseUrl}/login`);
    await page.getByLabel('Email').fill(`${user}@example.test`);
    await page.getByLabel('Password').fill('demo-password'); // throwaway, set by the reset
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('Your notes').waitFor();
    await page.close();
  },
  async reset(profile, variant, env) {
    env.assertTarget();
    const { stdout } = await env.exec('node', ['adapter/reset.mjs', profile, variant ?? '']);
    return env.lastJsonLine(stdout); // e.g. { noteIds: [1,2,3] }
  },
  ready: { busy: ['[aria-busy="true"]', '.spinner'] },
  async versions(env) {
    const { stdout } = await env.exec('node', ['--version']);
    return { node: stdout.trim() };
  },
};
```
