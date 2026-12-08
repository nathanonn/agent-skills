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

Observations: things a video shows that are not failures (by design, accepted), each with who accepted it and when.
- <what the video shows>: <why it is not a failure> (<who>, <date>)

Re-recording rounds:
- <date>: <story ids> re-recorded because <class of note>.

## Recording environment

<Paste the block `run.mjs --report` prints, built from the latest non-scratch records; replace it after every recording round.>
- Command(s): filled by a recording run
- Versions: filled by a recording run
- Resolution and encoding: filled by a recording run

## Not covered

| Flow | Why | Tested instead in |
|---|---|---|

## Profiles

- `<profile-key>`: <state it creates>

## Variants

- `<variant-key>`: <what it changes> (leave this section out when the project has no variants)
