# Phase 2: write stories

Goal: `run.mjs --lint` reports no story-file errors for the release, and the user has approved the story list (ask once). A story file without matching scripts shows script problems in lint at this point; story-file errors are what to clear now.

## Steps

1. Ask the user which areas or flows matter most, what is out of scope, and which roles appear.
2. Read the specs, changelog, test plans and the UI code. Where specs and code differ, the code wins: write the UI wording from the shipped product and list each difference in the index intro.
3. Size the set by the Sizing rules below.
4. Group the stories into areas, one file per area at `<release>/stories/NN-<area>.md`, numbered in the order a new user meets them. Start from `templates/stories-area.md`.
5. Write the stories in the format below.
6. Fill `<release>/README.md` from `templates/index.md`: the stories table, Not covered, Profiles, Variants. Leave Result and Recorded as `not recorded`.
7. Run `--lint`, fix every story-file error, show the user the story list.

## Sizing

- One story per user goal: a flow a release note would mention, shown on its clean path. This sizing holds also when the user skips approving the list.
- Error, permission, empty-state and guard variations of a goal go to the index "Not covered" with where they are tested, or "not tested". A variation earns its own story only when it is itself the release's feature (for example a new permission screen).

## Format

One Markdown file per area: a title, one sentence on the area, then stories separated by a blank line.

```markdown
## US-01 — Short title

- **<VariantLabel>:** Free · **Role:** Team owner
- **Starting state:** `fresh` (profile) · variant `free`.
- **Video:** `videos/us-01-short-slug.mp4` · **Script:** `scripts/us-01-short-slug.mjs`
- **Source:** ids of specs, test cases or code paths this story demonstrates

As a <role> who <situation>, I want to <goal>, so that <benefit>.

**Steps**
1. Open "Menu" › "Screen".
2. Click "Button label".
3. ...

**Expected (checked by the script)**
- After step 2 the screen shows the heading "Exact heading".
```

The linter reads the profile and variant from the Starting state bullet: the profile as `` `key` (profile) ``, the variant as `variant \`key\`` (or `<variantLabel lowercased> \`key\``, for example ``plan `free` ``). The metadata line names the variant with the config's `variantLabel`; leave it out when the config declares no variants.

Optional parts follow the variant in the Starting state bullet, in this order and only when they apply: `· logged out` (the script sets `loggedOut: true`), `` · `prepare`: <what it changes> ``, `· viewport <W>×<H>` (the script's `viewport`). The linter warns when `logged out` or the viewport differs from the script.

## Writing rules

- ID `US-NN`: two digits (three above 99), unique and ascending across all area files in order; gaps are allowed because IDs are never reused. Slug: at most 5 words, lowercase, hyphens. Files: `us-NN-<slug>.mjs` and `.mp4`.
- 3 to 10 steps, each one user action (open, click, type, choose), exact UI labels in quotes as the screen shows them. What the screen then shows belongs in an Expected line, so "Look at ..." is a check, not a step. More than 10 steps: split the story.
- Each Expected line is one checkable fact (text, count, attribute, URL, visible or not), tied to a step ("After step 3 ..."), exact strings quoted. `<n>` means the same number in both places.
- Check the outcome where it matters (stored state, the visitor's view, a notice's text), not only that a click worked.
- A story is a clean path of about 30 to 60 seconds for a full flow; short flows may be shorter.
- On-screen content is realistic: a believable name, titles and copy, never "test", "foo" or lorem ipsum.
- A story names exactly one profile and, when variants exist, exactly one variant. A story whose behaviour is identical on every variant may be labelled "All variants" in the story file and index; it is still recorded once, on the one variant in `story.variant`. Set `story.appliesToAll: true` in the script; the title card then says so, and the linter warns when the label and the flag disagree.
- Re-entering this phase: add stories under new IDs; leave existing stories and the user's edits alone unless asked.
