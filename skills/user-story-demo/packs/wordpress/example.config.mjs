// <demos dir>/demo.config.mjs, using the WordPress pack (copied to <demos dir>/adapter/).
// SAFETY: the reset rebuilds the target before every story. Use a disposable second site only,
// never the development site or any site with content worth keeping.
import { wordpress } from './adapter/adapter.mjs';

export default wordpress( {
	product: 'Example Plugin',
	baseUrl: 'http://localhost:8662', // a disposable wp-env tests site
	targets: { disposable: true, urls: [ 'http://localhost:8662' ] },
	users: { admin: { role: 'Site owner' }, editor: { role: 'Editor' } },
	profiles: { fresh: { description: 'Plugin just installed' }, demo: { description: 'Demo content and rules' } },
	variants: { free: { label: 'Free' }, premium: { label: 'Premium' } },
	variantLabel: 'Plan',
	resetCommand: [ 'bash', 'adapter/seed.sh' ], // the project's own reset, built on the pack skeleton
	resetEnv: { WP_CLI: 'wp --path=/path/to/disposable/site', WP_VERSION_PLUGINS: 'example-plugin' }, // how seed.sh reaches WP-CLI; plugins `versions` reports
	password: '', // set the same throwaway value as DEMO_PASSWORD in seed.php; never a real credential
	jobHooks: [ 'example_plugin_*' ], // scheduled hooks d.runJobs() runs
	resetNotes: 'Deletes every post, page, user and plugin setting on the disposable site and seeds the demo content.',
	cdpUrl: process.env.CDP_URL,
} );
