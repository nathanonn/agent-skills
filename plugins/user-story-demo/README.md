# user-story-demo

Record checked MP4 demo videos of a web app's user stories, where each video doubles as a test. Includes a WordPress pack. Beta.

Version 0.1.0 (beta) · Works with: Any agent · [SKILL.md](skills/user-story-demo/SKILL.md)

**Beta.** Version 0.1.0. It is built for any web app a browser can open, and ships a WordPress pack. So far it has been tested only on a few WordPress plugins. Other web apps and stacks are untested and may hit gaps. Issues and reports are welcome.

## What it does

**Record a short MP4 for each user story, where the video is also the test.**

Writes the stories from your specs and code, scripts each one, and records it in a browser against a disposable copy of your app. The script checks every expected outcome on screen, so a passing run is both the demo and the proof. A failed check is kept and reported as a finding about the app, never loosened to pass. After feedback you can re-record a single story. It works with any project that has a URL a browser can open, a way to log in and a way to reset its data. A WordPress pack covers login, reset and the block editor.

## Say

- "record demo videos of the user stories for this release"
- "re-record US-03 after this feedback"
- "write the user stories for this plugin and script them"

Slash command: `/user-story-demo` (npx or manual install), `/user-story-demo:user-story-demo` (marketplace install).

## Example

```
Record demo videos of the user stories for release 1.2.0. The target is the local test site on port 8899.
```

The skill sets up a demo folder in your project, proposes the story list for your approval, writes and runs the scripts, and reports each video with its checks. With a marketplace install, use `/user-story-demo:user-story-demo` as the slash command.

## Requirements

- Node.js 20 or newer. Setup runs `npm ci` in the toolkit copy, which installs the pinned Playwright; its own installer then fetches the matching browser and ffmpeg build on first use.
- `ffmpeg` on your `PATH`, to encode the MP4 files.
- A disposable target instance with a login and a way to reset its data to a known state. The recorder wipes the target before every story, so never point it at production or at data you want to keep. The skill stops and asks if you name a live URL.
- Tested on a few WordPress plugins only; other stacks are untested.

Shared tools: see [Requirements](../../README.md#requirements).

## Install

```
/plugin install user-story-demo@nathanonn-agent-skills
npx skills add nathanonn/agent-skills --skill user-story-demo
```

More options: [docs/install.md](../../docs/install.md).
