WordPress sites and plugins (wp-login, WP-CLI, block editor)

# WordPress pack

Helpers for recording demos of a WordPress site or plugin. Copy the files below into `<demos dir>/adapter/` (never into `_toolkit/`; `seed.*` from `reset-skeleton/`); `example.config.mjs` is the starting point for `<demos dir>/demo.config.mjs`. The core toolkit never imports this pack, and everything goes through the normal `demo.config.mjs` contract.

| File | Role |
|---|---|
| `adapter.mjs` | `wordpress(options)` returns a config with `login`, `reset`, `restore`, `runJobs` (with `jobHooks` only), `versions` and `ready` filled in; `seedOp(env, op, …)` runs a project op from `prepare` |
| `login.mjs` | Logs a user in through `wp-login.php` in the unrecorded context |
| `editor.mjs` | Block-editor helpers for scripts: `canvas`, `titleField`, `openFromPostsList`, `editorReady`, `saveButton`, `savePost`, `selectPostTab`, `openSidebarPanel`, `newLineAboveContent`, `closeInserter` |
| `reset-skeleton/seed.sh` | Reset runner skeleton (copy to `adapter/seed.sh`): ops `profile`, `restore`, `jobs`, `versions`, plus project ops |
| `reset-skeleton/seed.php` | Starting-state skeleton (copy to `adapter/seed.php`) the project fills; `demo_user()` and `demo_post()` helpers |
| `example.config.mjs` | A `demo.config.mjs` written with `wordpress()` |

## The target

- **A disposable second site, never the development site.** Use a site that exists only to be reset, for example a wp-env tests site or a throwaway install. The reset wipes posts, users and settings before every story.
- **A test-suite run may wipe it.** A PHPUnit run, for example, reinstalls the tests database and can leave your plugin inactive or another theme active. The profile reset must rebuild everything it needs (activate the plugin and theme, seed content), so running the reset again is always enough.
- **Paid-plan variants are simulated, never licensed.** A paid variant writes a must-use plugin shim that makes the product read that plan; `restore` removes every shim. Never install or activate a real licence on the demo site.
- **A site shared with the test suite gets its baseline back.** When the disposable site is also the test suite's site, list every setting the reset changes outside content (theme, dev plugins such as Query Monitor, plan) and have `restore` set each one back to the suite's baseline. Users are shared too: `demo_user()` resets an existing user's password and display name on every reset, so reuse the password the suite already uses for those accounts (set it as `DEMO_PASSWORD` in `seed.php` and the adapter's `password`) and pass their existing display names, or seed separate demo users the suite never logs in as. The skeleton ships `DEMO_PASSWORD` empty and `reset` refuses to run until it is set, so the suite's logins are never overwritten by a built-in value.
- **The reset only runs on a local or development site.** `seed.php` and `seed.sh` refuse every op unless `wp_get_environment_type()` is `local` or `development`; mark a disposable site with `define( 'WP_ENVIRONMENT_TYPE', 'local' );` in its wp-config.php (wp-env already does). The pack needs WordPress 5.5 or newer, where `wp_get_environment_type()` arrived. The guard is a backstop against production and staging sites, not proof that a site is disposable: wp-env's dev site is `local` too, so the disposable-target rule still applies. Never set `WP_ENVIRONMENT_TYPE` (environment variable or constant) to get past the guard.
- **The project fills in a throwaway password.** Setup picks a fresh value, for example `openssl rand -hex 12`, and writes the same value into `seed.php`'s `DEMO_PASSWORD` and the config's `password`, unless the site is shared with a test suite (see the shared-site note): then reuse the suite's password or seed separate demo users. Never a real password.

## Wiring

```js
import { wordpress } from './adapter/adapter.mjs';
export default wordpress( {
  /* the normal fields: product, baseUrl, targets, users, profiles, variants, variantLabel, … */
  resetCommand: [ 'bash', 'adapter/seed.sh' ],        // run in the demos dir through env.exec
  resetEnv: { WP_CLI: 'wp --path=/srv/demo-site', WP_VERSION_PLUGINS: 'my-plugin' }, // extra environment for every call
  password: '<the throwaway password seed.php sets>', // or users.<name>.password; never a real one
  jobHooks: [ 'myplugin_*' ],                         // what d.runJobs() runs; leave out for none
} );
```

What the adapter runs (all async through `env.exec`, which sets `BASE_URL`):

| Hook | Command | Result |
|---|---|---|
| `reset` | `<resetCommand> profile <profile> <variant>` | last JSON line, becomes `d.state`; no JSON line fails with the raw output |
| `restore` | `<resetCommand> restore <defaultVariant>` | after every story (rename the op with `restoreOp`) |
| `runJobs` | `<resetCommand> jobs <hook…>` | non-blocking; `name_*` matches a prefix; only defined when `jobHooks` lists a hook |
| `versions` | `<resetCommand> versions` | `{ WordPress, PHP, Theme }` plus the title and version of each plugin slug in `WP_VERSION_PLUGINS` (space-separated, in `resetEnv`; list the plugin under test) |
| `login` | `login.mjs` | user key = login name, or `users.<name>.login` |

`ready` defaults to `busy: ['.components-spinner', '[aria-busy="true"]']`. Any hook or field you pass yourself wins over the pack's.

**`WP_CLI`.** `seed.sh` runs WP-CLI through the command prefix in `WP_CLI` (split on spaces; default `wp`). It assumes no Docker or wp-env: set the prefix your stack needs, for example `wp --path=/var/www/demo`, `ssh demo-box wp --path=/srv/site`, `docker compose exec -T wordpress wp`, or a wp-env run on its tests container. The prefix must pass stdin through (`seed.php` is piped to `wp eval-file -`). Status lines a wrapper prints on stderr are ignored.

WP-CLI runs with PHP's default 128 MB memory limit, which heavier sites (WooCommerce, for example) can run out of during a reset. Raise it in the prefix by calling WP-CLI through PHP: `WP_CLI="<prefix> php -d memory_limit=512M /usr/local/bin/wp"`, for example `npx wp-env run cli php -d memory_limit=512M /usr/local/bin/wp` (use the path of `wp` inside the container or host). wp-env swallows `--help` (it shows its own help, not WP-CLI's), so do not use it to test a wp-env prefix; run `$WP_CLI option get home` instead.

**Identity check.** `seed.sh` exits 2 unless `wp option get home` equals `BASE_URL`, so a prefix that reaches the wrong site never resets it.

**Downloads with a remote browser.** When the browser runs in a container or on another machine, set `readRemoteFile` in the config to copy the file out of it (for example `docker exec <container> cat <path>`); that command belongs to the project, not to this pack.

**Scripts.** Import editor helpers from the adapter copy: `import { canvas, savePost } from '../../adapter/editor.mjs';` (from `<release>/scripts/`).

**`prepare`.** Run a project op of the reset script with `import { seedOp } from '../../adapter/adapter.mjs'; await seedOp( env, 'my-op', … );`. It uses the config's `resetEnv` and the script's identity check, and returns the op's JSON line. Never call WP-CLI directly from a script.

## Pitfalls

- **WP-Cron does not run by itself** where the site cannot reach its own URL (common in containers). Trigger events from the reset or with `d.runJobs()` by hook name, not `wp cron event run --due-now`: each failed spawn holds the `doing_cron` lock and `--due-now` then skips.
- **Disposable second site only**, never the development site. A PHPUnit run wipes a tests site: reset again afterwards (the profile reset rebuilds everything).
- **The block-editor canvas is an iframe** (`iframe[name="editor-canvas"]`); use `canvas(page)`. On WordPress 7 an inserted synced or section pattern needs "Edit pattern" before its block toolbar shows. In the slash-command menu click the option instead of pressing Enter.
- **Steps hooked on `init`** (one-time upgrade routines) fire during seeding and login. To show one in a video, hold it with a must-use plugin and an option the plugin releases on the first recorded screen load.
- **Paid-plan variants** use a must-use plugin shim; `restore` removes every shim (list them all, including ones older tooling may have left).
- **`wp-login.php` needs a GET first** (it sets the test cookie) before the form POST; `login.mjs` does this.
- **Admin notices and welcome guides** cover the screen: dismiss them in `seed.php` (user meta, editor preferences) rather than in scripts. `demo_user()` turns off the editor welcome guides, the Dashboard welcome panel and the core pointers.
- **Users survive a reset**, and so do their dismissals and hints: list the product's user-meta prefixes in `DEMO_USER_META_PREFIXES` so every reset clears them.
- **Content created from WP-CLI has no author** (WP-CLI has no current user), so lists show a dash: create it with `demo_post()`, which names the seeded admin.
- **Dev-only admin-bar nodes and notices**: hide them with the config's `pageCss`, not in scripts; it applies to logged-out stories too.
