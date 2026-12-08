# User stories — <Product> <release>

<Who the stories describe, which product and release they cover, and where edge cases are tested (the project's automated tests).>

Where the specs and the shipped UI differ, the shipped UI wins. Differences found:
- <spec wording> vs <UI wording> (<where>)

<YYYY-MM-DD> · <N> stories · area files: `stories/01-<area>.md`, `stories/02-<area>.md`

## Stories

| ID | Title | Area file | <VariantLabel> | Video | Result | Recorded |
|---|---|---|---|---|---|---|
| US-01 | <Title> | `stories/01-<area>.md` | <variant label or All variants> | `videos/us-01-<slug>.mp4` | not recorded | not recorded |

Result is `pass`, `fail` or `not recorded`, and is filled from non-scratch run records only.

## Findings

Real app bugs a check caught or a video showed.

| ID | Symptom | Status | Fix commit |
|---|---|---|---|

Re-recording rounds:
- <date>: <story ids> re-recorded because <class of note>.

## Recording environment

- Command(s): `<copy each distinct "command" of the latest .last-run/*.json records exactly>`
- Versions (copy exactly as the run printed them): <app stack, browser, Playwright> on <date>
- Resolution and encoding: <as printed by the run>

## Not covered

| Flow | Why | Tested instead in |
|---|---|---|

## Profiles

- `<profile-key>`: <state it creates>

## Variants

- `<variant-key>`: <what it changes> (leave this section out when the project has no variants)
