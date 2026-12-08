# Phase 4: record

Goal: every story has an MP4, each latest run exits 0 or exits 1 with a Finding in the index, and no reviewer note is open. Reviewer notes are triaged, not debated: load `feedback-triage.md`.

Time: one story takes about 70 seconds (about 12 of them reset); 35 stories take about 45 minutes. Plan batches and tell the user.

## Full recording (4a)

1. Pick the pilot (default: a representative mid-length story) and record it alone: `node <demos dir>/_toolkit/run.mjs us-NN`. The first run against an origin needs its confirmation (see `setup.md`).
2. Show the user the MP4 path, size, duration and a contact sheet (`review.md`). The user judges size, readability and pace.
3. Fix standards once (config `pacing`, `ready`, `viewport`) and re-record the pilot when its picture changed.
4. Record batches of about 5 to 8: `run.mjs us-04 us-05 ...`; report PASS or FAIL per story after each batch. Several stories continue past a failing story; the exit code is the worst one.
5. Handle each failure through `feedback-triage.md`.

## Re-record one story (4b)

Triage the note, apply its fix, run `run.mjs us-NN`. Then run a regression scratch run for every other story that shares the changed script, profile or helper (below). Only the stories whose picture changed overwrite `videos/`; commit the re-recordings once, since git history keeps every version of each binary.

Finish with `run.mjs --lint` and `run.mjs --report`: fix every drifted index row from its latest non-scratch record, replace Recording environment with the block `--report` prints, add a Re-recording rounds line (date, story IDs, triage class), say which rows changed, and report once both are clean.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Every expectation passed, no step failed |
| 1 | A check or step failed; the MP4 is still written and the failing check named |
| 2 | Environment, config, safety, navigation-guard, adapter hook (reset, login, restore) or encoder problem, or a script that fails to load or validate. Usually no MP4 is written for that story; a `restore` failure after a good recording still writes the MP4. The run record always says `error` |

A story that exits 1 because of a real app bug and has a Finding in the index counts as recorded (phase 5).

## Scratch runs

`VIDEO_DIR=<folder> node <demos dir>/_toolkit/run.mjs us-07` writes the MP4 to that folder and the record to `<release>/.last-run/scratch/`; `--no-video` skips recording and encoding and also writes a scratch record. Scratch records never fill the index.

A **regression run** checks that a fix did not break another story: set `VIDEO_DIR`, read only the exit code and check results, never copy its MP4 into `videos/`. Without `VIDEO_DIR` a run overwrites the committed video; the runner warns when it is about to overwrite an MP4 that git tracks.

## Remote browser downloads

With a CDP browser on another machine or in a container, a download's bytes stay there. Fetch them with a `readRemoteFile` hook in the config, then read the download in the script with `d.readDownload(download)`. Generic example (the real command belongs to the project):

```js
// demo.config.mjs (needs: import { readFile } from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';)
async readRemoteFile(remotePath, env) {
  // exec decodes output as text, so copy the file out and read the bytes locally.
  const local = path.join(os.tmpdir(), `usd-download-${Date.now()}`);
  await env.exec('scp', [`browser-host:${remotePath}`, local]);
  return readFile(local);
}
```

Read the download before the story ends; the recording context deletes the file when it closes.

## Pitfalls

- Never block the Node event loop while recording (the encoder shares the process): every hook the run calls is async.
- A routine that runs on the first request after a reset (a migration, a one-time upgrade) fires during seeding or login. To show it in the video, hold it behind a flag the adapter releases on the first recorded screen load.
- Regression runs without `VIDEO_DIR` overwrite committed videos.
- Re-record only stories whose picture changed.
- The first thing a recording shows is the title card; everything before it is trimmed, so slow loads before `d.titleCard()` cost nothing in the video.
