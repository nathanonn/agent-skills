WordPress sites and plugins (wp-login, WP-CLI, block editor)

# WordPress pack

Helpers for recording demos of a WordPress site or plugin. Copy every file below into `<demos dir>/adapter/` (never into `_toolkit/`); the core toolkit never imports this pack, and everything goes through the normal `demo.config.mjs` contract.

| File | Role |
|---|---|
| `adapter.mjs` | `wordpress(options)` returns a config with `login`, `reset`, `restore`, `runJobs`, `versions` and `ready` filled in |
| `login.mjs` | Logs a user in through `wp-login.php` in the unrecorded context |
| `editor.mjs` | Block-editor helpers for scripts: `canvas`, `titleField`, `openFromPostsList`, `editorReady`, `saveButton`, `savePost`, `selectPostTab`, `openSidebarPanel`, `newLineAboveContent`, `closeInserter` |
| `reset-skeleton/seed.sh` | Reset runner skeleton (copy to `adapter/seed.sh`): ops `profile`, `restore`, `jobs`, `versions`, plus project ops |
| `reset-skeleton/seed.php` | Starting-state skeleton (copy to `adapter/seed.php`) the project fills |
| `example.config.mjs` | A `demo.config.mjs` written with `wordpress()` |

## The target

- **A disposable second site, never the development site.** Use a site that exists only to be reset, for example a wp-env tests site or a throwaway install. The reset wipes posts, users and settings before every story.
- **A test-suite run may wipe it.** A PHPUnit run, for example, reinstalls the tests database and can leave your plugin inactive or another theme active. The profile reset must rebuild everything it needs (activate the plugin and theme, seed content), so running the reset again is always enough.
- **Paid-plan variants are simulated, never licensed.** A paid variant writes a must-use plugin shim that makes the product read that plan; `restore` removes every shim. Never install or activate a real licence on the demo site.

## Wiring

```js
import { wordpress } from './adapter/adapter.mjs';
export default wordpress( {
  /* the normal fields: product, baseUrl, targets, users, profiles, variants, variantLabel, … */
  resetCommand: [ 'bash', 'adapter/seed.sh' ],        // run in the demos dir through env.exec
  resetEnv: { WP_CLI: 'wp --path=/srv/demo-site' },   // extra environment for every call
  password: '<the throwaway password seed.php sets>', // or users.<name>.password; never a real one
  jobHooks: [ 'myplugin_*' ],                         // what d.runJobs() runs
} );
```

What the adapter runs (all async through `env.exec`, which sets `BASE_URL`):

| Hook | Command | Result |
|---|---|---|
| `reset` | `<resetCommand> profile <profile> <variant>` | last JSON line, becomes `d.state`; no JSON line fails with the raw output |
| `restore` | `<resetCommand> restore <defaultVariant>` | after every story (rename the op with `restoreOp`) |
| `runJobs` | `<resetCommand> jobs <hook…>` | non-blocking; `name_*` matches a prefix |
| `versions` | `<resetCommand> versions` | `{ WordPress, PHP }` as the site reports them |
| `login` | `login.mjs` | user key = login name, or `users.<name>.login` |

`ready` defaults to `busy: ['.components-spinner', '[aria-busy="true"]']`. Any hook or field you pass yourself wins over the pack's.

**`WP_CLI`.** `seed.sh` runs WP-CLI through the command prefix in `WP_CLI` (split on spaces; default `wp`). It assumes no Docker or wp-env: set the prefix your stack needs, for example `wp --path=/var/www/demo`, `ssh demo-box wp --path=/srv/site`, `docker compose exec -T wordpress wp`, or a wp-env run on its tests container. The prefix must pass stdin through (`seed.php` is piped to `wp eval-file -`). Status lines a wrapper prints on stderr are ignored.

**Identity check.** `seed.sh` exits 2 unless `wp option get home` equals `BASE_URL`, so a prefix that reaches the wrong site never resets it.

**Downloads with a remote browser.** When the browser runs in a container or on another machine, set `readRemoteFile` in the config to copy the file out of it (for example `docker exec <container> cat <path>`); that command belongs to the project, not to this pack.

**Scripts.** Import editor helpers from the adapter copy: `import { canvas, savePost } from '../../adapter/editor.mjs';` (from `<release>/scripts/`).

## Pitfalls

- **WP-Cron does not run by itself** where the site cannot reach its own URL (common in containers). Trigger events from the reset or with `d.runJobs()` by hook name, not `wp cron event run --due-now`: each failed spawn holds the `doing_cron` lock and `--due-now` then skips.
- **Disposable second site only**, never the development site. A PHPUnit run wipes a tests site: reset again afterwards (the profile reset rebuilds everything).
- **The block-editor canvas is an iframe** (`iframe[name="editor-canvas"]`); use `canvas(page)`. On WordPress 7 an inserted synced or section pattern needs "Edit pattern" before its block toolbar shows. In the slash-command menu click the option instead of pressing Enter.
- **Steps hooked on `init`** (one-time upgrade routines) fire during seeding and login. To show one in a video, hold it with a must-use plugin and an option the plugin releases on the first recorded screen load.
- **Paid-plan variants** use a must-use plugin shim; `restore` removes every shim (list them all, including ones older tooling may have left).
- **`wp-login.php` needs a GET first** (it sets the test cookie) before the form POST; `login.mjs` does this.
- **Admin notices and welcome guides** cover the screen: dismiss them in `seed.php` (user meta, editor preferences) rather than in scripts.
