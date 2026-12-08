# Agents

## One agent, no helpers

Every phase works for a single agent that has a shell, file read and write, and some way to look at the page for selectors (a browser tool, screenshots, or the page source). Commands are plain shell and Node and print what they did. State lives on disk (`<release>/.last-run/`, the index, the story and script files), so a new session resumes from files: detect the phase as `SKILL.md` describes and continue.

Ask the user one short question per pause: the target confirmation, the pilot review, the Findings list.

## Optional hints for sub-agents

Use them only when the session has sub-agents; none is required.

- **Pilot first.** One story, reviewed by the user, before any batch.
- **One recorder at a time.** Only one agent runs `run.mjs` against a shared target.
- **Read-only work in parallel.** Reading specs and code for stories, selector discovery and frame review can run side by side.
- **Writers one at a time.** Agents that edit scripts or stories take turns on the same files.
- **Fresh eyes.** Give the frame review to an agent that did not write the script.
- **Hand-back.** A sub-agent returns changed paths and run results; the main session records Findings and commits.
