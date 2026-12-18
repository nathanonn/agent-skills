# Phase 1: set up

Goal: `node <demos dir>/_toolkit/run.mjs --check` exits 0. Propose every answer you can read from the repo; ask only for the rest, in one short message.

## Questions

1. Demos dir (default `docs/user_stories_demo/`) and the release label (the folder name, for example `2.0.0`).
2. The disposable target URL(s), and confirmation that they hold nothing worth keeping. When the user names a development, staging-with-real-data or production URL, ask before starting or resetting anything, with a concrete offer:
   - The project documents how to run a separate local instance (README, a developer guide, package scripts): name the exact command, say why it shares no data with the named URL (its own database, in-memory data) or that you can't tell, and offer to run it on a free port as the target.
   - Otherwise: ask for a disposable URL.

   Wait for the answer; leave the named URL untouched either way.
3. How the app logs users in (the method, for example a login form, SSO or a token) and which users exist with their roles. Never ask for or accept a real password, token or other credential in the conversation: the reset seeds demo users with a throwaway password the adapter sets. If the user offers a real credential, decline it and use seeded demo users instead.
4. How to reset data; how each profile (a named starting state) is built.
5. Variants, if the project has a second axis such as plan or role (see the adapter contract).
6. Browser: local Chromium (default), or a CDP URL of a browser on another machine or container.
7. Whether background jobs matter, and the command that runs the due ones.
8. Whether a pack fits: read the first line of each `packs/*/PACK.md` in this skill, offer a match, and copy the files its `PACK.md` lists to `<demos dir>/adapter/`. With no match, write the adapter from `templates/demo.config.mjs`.

## Steps

1. Create the tree:

```
<demos dir>/
├── demo.config.mjs      one config for all releases
├── adapter/             project code: reset scripts, helpers (never inside _toolkit/)
├── _toolkit/            the shared toolkit copy
└── <release>/{stories,scripts,videos}
```

2. Copy `toolkit/` to `<demos dir>/_toolkit/`, leaving out `node_modules` (the copy command is under "Toolkit version and upgrades"). Run `npm ci` inside `_toolkit/`. Nothing else from this skill goes into the project except a chosen pack's files (to `adapter/`) and the templates you fill in.
3. Write `<demos dir>/demo.config.mjs` from `templates/demo.config.mjs`, or from the chosen pack's `example.config.mjs` (field reference: `adapter-contract.md`; the pack's `PACK.md` says which files go where and what the project fills in); project code lives in `adapter/` or the config.
4. Add the lines of `templates/gitignore-snippet.txt` to the project's `.gitignore`, with the demos dir filled in. Then run `git check-ignore -v <demos dir>/<release>/videos/x.mp4`: if it prints a project rule that ignores MP4s, ask the user whether the videos go in git, and on a yes add `!<demos dir>/*/videos/*.mp4` below that rule.
5. Fill `<release>/README.md` from `templates/index.md` later, in phase 2.
6. Run `--check`. The browser and ffmpeg builds are installed by the command that the preflight line prints when one is missing (the pinned Playwright's own installer).

## What `--check` does, in this order

Config valid, then safety (baseUrl on `targets.urls`), then preflight (target answers HTTP; browser reachable or launchable; baseUrl opens in a page of that browser; host `ffmpeg`; the pinned Playwright's ffmpeg build), then it prints the reset hook's first source lines plus `resetNotes`, then the target confirmation, then `reset` for the first profile and `defaultVariant`, then `login` for every user, `versions`, and `restore`. It records nothing. This is the only place the first reset happens besides a story run.

**First-use safety.** Before the first reset against an origin the user confirms that the target may be wiped. Show the user the printed reset lines and `resetNotes`. With a terminal the runner asks; with no terminal it exits 2 with "ask the user, then rerun with --yes-target <origin>". Then ask the user (one short question that names the origin and what the reset deletes) and, on a yes, rerun with `--yes-target <origin>`. The origin must equal the normalised origin exactly: lowercase scheme and host, default port stripped, no trailing slash. The confirmation is stored per machine in `_toolkit/.confirmed-targets.json`; a changed origin asks again.

## Toolkit version and upgrades

Compare `<demos dir>/_toolkit/TOOLKIT_VERSION` with `toolkit/TOOLKIT_VERSION`. When they differ, show the user the diff and ask; on the user's OK, re-copy the toolkit over `_toolkit/` excluding `node_modules` and `.confirmed-targets.json`, delete each file the diff lists as only in `_toolkit/`, run `npm ci`, and rerun the diff (it prints nothing). `adapter/`, the config and releases stay untouched. With `<skill>` the absolute path of this skill's folder:

```
diff -ru --exclude=node_modules --exclude=.confirmed-targets.json <demos dir>/_toolkit <skill>/toolkit
node -e 'require("fs").cpSync(process.argv[1], process.argv[2], { recursive: true, filter: (s) => !/(^|[\\/])(node_modules|\.confirmed-targets\.json)$/.test(s) })' <skill>/toolkit <demos dir>/_toolkit
```

The same `node -e` line makes the first copy in step 2 (a plain recursive copy would bring the skill's own `node_modules`).

Moving from 0.1.0 re-copies only `_toolkit/`. A project's own `adapter/seed.php` from 0.1.0 has no environment-type guard and the old shared password, and its `seed.sh` has no type guard. Compare both with the pack skeleton (other skeleton changes there are comments only), and offer to add the guards and the reset's empty-password check. Offer a fresh throwaway password in both `seed.php` and the config, unless the site is shared with a test suite: then keep the suite's password (PACK.md, shared-site note).

## Pitfalls

- The video encoder runs in the same Node process as the recorder: every adapter function and helper is async (see `adapter-contract.md`).
- Playwright's `recordVideo` needs the ffmpeg build of the pinned Playwright version. Pin it exactly in `_toolkit/package.json` and install with that version's own installer; a Playwright bundled in another tool may lack it. The host `ffmpeg` on `PATH` is a second, separate requirement (it encodes the MP4).
- In CDP mode the browser's `localhost` is not Node's: the target port must be reachable from the browser's machine. Preflight fails with the browser's error when baseUrl does not open there. The Playwright ffmpeg build is needed where Node runs.
- Environment variables override the config for a run: `BASE_URL` (safety-checked), `CDP_URL`, `VIDEO_DIR`, `DEMO_RELEASE`, `DEMO_CONFIG`, `PLAYWRIGHT_BROWSERS_PATH`.
- Re-entering setup: ask before replacing a config or adapter file the user has edited.
