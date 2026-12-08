// <release>/scripts/us-NN-<slug>.mjs: steps and checks only.
// Everything comes from `d` (d.page is the Playwright page); do not import playwright.

export const story = {
  id: 'US-NN', // matches the file name
  title: '<Short title>',
  profile: '<profile-key>', // a key of config.profiles
  // variant: '<variant-key>', // required when the config declares variants
  video: 'us-NN-<slug>.mp4', // same name as this file
  // user: '<user-key>', loggedOut: true, users: ['<second user>'], viewport: { width: 390, height: 844 },
  // appliesToAll: true, // the story file labels it "All …" variants
  expectations: [
    // text is the story file's Expected line, verbatim.
    { id: 'E1', label: '<Badge text>', text: 'After step 2 the screen shows the heading "<Exact heading>".' },
    { id: 'E2', label: '<Badge text>', text: 'After step 4 the notice reads "<Exact notice text>".' },
  ],
};

// Optional: extra seeding after reset, before recording (async only). A returned object joins d.state.
// export async function prepare(env) {}

export async function run(d) {
  await d.goto('/<starting path>');
  await d.titleCard();

  await d.step(1, 'Open the <screen>');
  await d.click(d.page.getByRole('link', { name: '<Screen>' }));

  await d.step(2, 'Click <Button label>');
  await d.click(d.page.getByRole('button', { name: '<Button label>' }));
  await d.check('E1', (t) =>
    t.text('heading', d.page.getByRole('heading', { level: 1 }), '<Exact heading>'),
  );

  await d.step(3, 'Type the <field>');
  await d.type(d.page.getByLabel('<Field label>'), '<realistic value>');

  await d.step(4, 'Click <Save label>');
  await d.click(d.page.getByRole('button', { name: '<Save label>' }));
  await d.check('E2', (t) => t.text('notice', d.page.getByRole('status'), '<Exact notice text>'));
}
