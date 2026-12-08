# Feedback triage

Load this for every reviewer note, a failing story or a user remark on a recorded video. Classify the note out loud before changing anything, and record the class in the Findings or the commit message.

| Class | Signs | Fix path | Re-record? |
|---|---|---|---|
| Story wording | A label, title or Expected text is wrong or unclear | Edit the story file; mirror it in `story.expectations`, the script and, for step text, the `d.step` caption; `--lint` | Only if on-screen text changed (title, badge label, captions) |
| Script / pacing | Caption too long, covered click, too fast or slow, cursor misses, blank frames | Edit the script or `config.pacing` | Yes, that story; when a shared helper or pacing default changed, scratch-regression the others |
| Recording setup | Wrong viewport, clipped layout, spinner caught, slow load, wrong starting data | Change `story.viewport`, `config.ready`, the profile or `prepare` | Yes, that story; a profile change: scratch-regression every story on that profile |
| Real app bug | A check fails for a correct script, or the video shows broken behaviour | Keep the check; record the fail; add a Finding; report to the user in the same reply; re-record after the app is fixed. If the user says it is by design, move it to the index Observations with their words and the date | Yes, after the fix; not for an Observation |

Done when each note has a class, the fix path was applied, the right stories were re-recorded or regression-run, and `--lint` and `--report` are clean (drifted index rows fixed from their non-scratch records).

## Rules

- A check keeps its strictness. If its Expected line misstates the intended behaviour, fix the story text first (wording class) and say so; a check never gets loosened to turn a fail into a pass.
- A note asking to loosen a correct check ("brittle", "just check that ...") is the user's decision: keep the check, tell the user what it proves and what the looser version would miss, and change it only after they agree. Apply the note's other points meanwhile.
- A real app bug stays recorded as fail (exit 1), appears in the index Findings (ID, symptom, status, fix commit) and is reported to the user at once. The story then counts as recorded; after the app fix, re-record it and update the Finding.
- After a fix only stories whose picture changed are re-recorded to `videos/`. Every other story that could be affected gets a scratch regression run (`VIDEO_DIR` set); read only its exit code and check results.
- Add a line per re-recording round to the index Findings (Re-recording rounds: date, story IDs, triage class).
