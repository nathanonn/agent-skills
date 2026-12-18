---
name: user-story-demo
description: Record checked MP4 demo videos of user stories. Write the stories from specs and code, script them, record, and re-record one after feedback. Use when a release needs demo videos or a demo must be re-recorded.
---

# User-story demo videos

Each story is one short MP4 and also a test: the script checks every expected outcome on screen, so a passing run is both the demo and the proof. Any web project works that has a URL a browser can open, a way to log in and a way to reset its data to a known state.

Skill paths below are relative to this skill's folder (the directory that holds this SKILL.md). `<demos dir>` is the project's demo folder (default `docs/user_stories_demo/`); commands run as `node <demos dir>/_toolkit/run.mjs ...` (`--help` lists the flags).

## Guardrails

- **Disposable target only.** The recorder resets the target's data before every story. Point the config at a throwaway instance that holds nothing worth keeping. If the user names a development, staging-with-real-data or production URL, stop and ask before starting or resetting anything: offer the project's documented command for a separate local instance on a free port (and whether it shares data with that URL), or ask for a disposable URL (setup reference, question 2). The reset wipes and reseeds the target, and the WordPress pack's reset refuses any site not marked local or development (a backstop, not proof a site is disposable; never set `WP_ENVIRONMENT_TYPE` to get past it).
- **Checks are never weakened.** A check that fails for a correct script is a finding about the app: keep the check, record the fail, report it. A check is wrong only when its Expected line misstates the intended behaviour: then fix the story text first and say so. A request to loosen a correct check ("brittle", "just check that ...") goes to the user first: say what the check proves, and change it only after they agree.

## The five phases

| # | Phase | Done when |
|---|---|---|
| 1 | Set up | `run.mjs --check` exits 0 |
| 2 | Write stories | `run.mjs --lint` reports no story-file errors and the user approved the story list |
| 3 | Write scripts | `run.mjs --lint` exits 0 and every script has a run record that reached its last check |
| 4 | Record | every story has an MP4; each latest run exits 0, or exits 1 with a Finding in the index |
| 5 | Review and index | `run.mjs --report` shows no index drift and no unexplained budget warning; the checklist is ticked |

Every phase ends by running its done-criterion as a command or file test, then reporting to the user.

## Pick the phase from files on disk

Read `<demos dir>` and the release folder, say which phase you start, and let the user name another one.

| State on disk | Phase |
|---|---|
| No `demo.config.mjs`, or `--check` fails | 1 |
| Config ok, release has no stories | 2 |
| Stories without scripts, or `--lint` fails | 3 |
| A story lacks a video, or its latest non-scratch record (`<release>/.last-run/<story>.json`) is `fail` with no Finding in the index | 4 |
| All stories have videos; each `fail` has a Finding | 5 |

A reviewer note on a finished demo is phase 4 (single story): start at the triage reference. Without a record, fall back to the index Result column. Scratch records (`.last-run/scratch/`) never count. Compare `<demos dir>/_toolkit/TOOLKIT_VERSION` with `toolkit/TOOLKIT_VERSION` before any phase; the setup reference says what to do when they differ.

Re-entering a phase never overwrites a file the user edited without asking.

## References

Load the one for the phase you are in; each holds that phase's pitfalls.

- Phase 1: `references/setup.md` (questions, folder tree, toolkit copy and upgrade, `--check`, first-use confirmation) and `references/adapter-contract.md` (every `demo.config.mjs` field, the `env` object, errors)
- Phase 2: `references/stories.md` (story format and writing rules)
- Phase 3: `references/scripts.md` (script contract, `d` and `t` helpers, pacing)
- Phase 4: `references/record.md` (pilot, batches, single re-record, exit codes, scratch runs); `references/feedback-triage.md` for every reviewer note
- Phase 5: `references/review.md` (frame review, budgets, index, checklist)
- Working with sub-agents or resuming a session: `references/agents.md`

Starting files for a project are in `templates/`: `demo.config.mjs`, `index.md`, `stories-area.md`, `story-script.mjs`, `gitignore-snippet.txt`.
