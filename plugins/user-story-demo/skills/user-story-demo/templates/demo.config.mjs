// <demos dir>/demo.config.mjs: the adapter between the toolkit and this project.
// Replace every <placeholder>. Field reference: references/adapter-contract.md in the skill.
//
// SAFETY: the recorder resets this target before every story. Point it only at a throwaway
// instance that holds nothing worth keeping. Never use a development, staging-with-real-data or
// production URL.

export default {
  product: '<Product name>', // title card and index
  baseUrl: '<http://localhost:PORT>', // the disposable target; env BASE_URL overrides (and is checked)

  // The disposable list. `urls` are the origins the target lives on; `allowNavigate` lists extra
  // origins a flow may pass through (single sign-on, payment pages). Any other navigation fails the run.
  targets: { disposable: true, urls: ['<http://localhost:PORT>'] },

  // Browser on another machine or container: set a CDP URL (or env CDP_URL). Unset launches Chromium locally.
  // cdpUrl: 'http://<host>:<port>',

  users: {
    // key: { role: 'Name shown in stories' }
    '<user-key>': { role: '<Role name>' },
  },

  profiles: {
    // key: { description: 'the starting state this profile builds' }
    '<profile-key>': { description: '<what the data looks like after reset>' },
  },

  // Optional second axis (plan, role, flag, region). Delete these three lines when there is none.
  // variants: { '<variant-key>': { label: '<Label>' } },
  // variantLabel: 'Plan',
  // defaultVariant: '<variant-key>',

  // Shown to the user before the first reset: say plainly what the reset deletes.
  resetNotes: '<Deletes every record in the demo app and recreates the demo users.>',

  // Log in through the real form in a fresh, unrecorded context. On return it must be authenticated.
  async login(context, user, env) {
    const page = await context.newPage();
    await page.goto(`${env.baseUrl}/<login path>`);
    await page.getByLabel('<Username label>').fill(user);
    await page.getByLabel('<Password label>').fill('<throwaway demo password set by reset>');
    await page.getByRole('button', { name: '<Sign in label>' }).click();
    await page.waitForURL('**/<path after login>**');
    await page.close();
  },

  // Bring the target to `profile` (and `variant`, undefined when there are none). Runs before every story.
  // The reset script prints its state as one JSON line; it becomes env.state and d.state.
  // Keep the command in this function: --check prints this function's source as the reset the user confirms.
  async reset(profile, variant, env) {
    env.assertTarget(); // refuses when baseUrl is not on targets.urls
    const { stdout } = await env.exec('<command>', ['adapter/<reset script>', profile, variant ?? '']);
    return env.lastJsonLine(stdout);
  },

  // Runs after every story, pass or fail: put the target back to its default state.
  // async restore(env) { await env.exec('<command>', ['adapter/<restore script>']); },

  // App versions for the index (the toolkit adds browser and Playwright versions).
  // async versions(env) { const { stdout } = await env.exec('<command>', ['--version']); return { app: stdout.trim() }; },

  // Run due background jobs; scripts call d.runJobs().
  // async runJobs(env) { await env.exec('<command>', ['adapter/<jobs script>']); },

  // Selectors that mean "still loading", checked before a screen counts as ready.
  ready: { busy: ['[aria-busy="true"]'] },

  // Optional: viewport, pacing, encode, budgets, output, browser, readRemoteFile, extra.
  // pageCss: '<CSS for every recorded page, e.g. hide dev-only toolbars>',
  // initScript: '<JS run in every recorded page before its own scripts>',
};
