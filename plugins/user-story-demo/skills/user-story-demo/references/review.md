# Phase 5: review and index

Goal: `run.mjs --report` shows no index drift and no unexplained budget warning, the checklist below is ticked, and the user has the report. Ask the user whether the Findings list is complete and whether to commit.

## Steps

1. Run `node <demos dir>/_toolkit/run.mjs --report`: sizes, durations, budget warnings, a Recording environment block built from the latest non-scratch records, and index drift (an index row that differs from the story's latest non-scratch record, a row without a video, a video without a row, a command of the latest records missing from Recording environment). A `NOTE` names pass or fail rows that have no record on this machine; they were not checked.
2. Review frames, not playback: `ffprobe -v error -show_entries format=duration,size -of default=nw=1 <mp4>` for metadata, and `run.mjs --contact-sheet us-NN` for a frame grid (it prints the PNG's path). Look at the sheet with the file viewer. A fresh pair of eyes is best: a pass with no memory of writing the script, or a separate agent where available.
3. Fill the index (`<release>/README.md`) from non-scratch records only: Result, Recorded, Recording environment (paste the block `--report` prints, replacing the old one), Findings, Observations, Not covered. Never type versions from docs.
4. Walk the checklist.

## Frame review list

Title card readable; captions match the steps and do not cover what is clicked; the cursor reaches each target; no spinner, blank or half-loaded screen; typing readable; every check shows a tick; the end card says all checks passed; nothing odd visible (stray notices, debug output, "test" content).

## Budgets and hosting

Defaults: about 3 MB per story and 60 MB per release (a 45-second story came to about 0.8 MB); change them in `config.budgets`. Exceeding a budget warns in `--report` and the run output and never changes the exit code. Note the hosting limits of wherever the project keeps the files (a git host's per-file and per-repository size limits). MP4s are committed to git by default; Git LFS or external storage are options for the project to choose and set up, not part of this skill. Never commit a WebM.

## Checklist

- [ ] Every story has a file, a script and a video.
- [ ] IDs are unique and ascending and slugs match file names.
- [ ] The full run exits 0, or each exit-1 story is a Finding in the index.
- [ ] Every video is within budget, or its warning is explained.
- [ ] The pilot was reviewed by the user and the rest spot-checked with frames.
- [ ] Result, Recorded and versions come from non-scratch records.
- [ ] Not covered is filled and says where each omitted flow is tested.
- [ ] The target is left in its default state (`restore` ran).
- [ ] Stories, scripts, videos and index go in one commit, following the project's own commit rules.
