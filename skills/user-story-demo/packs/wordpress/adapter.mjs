/**
 * WordPress pack: `wordpress( options )` returns a normal demo.config.mjs object with `login`,
 * `reset`, `restore`, `runJobs`, `versions` and `ready` filled in. Copied into
 * `<demos dir>/adapter/` (never into `_toolkit/`); the project supplies the reset command.
 *
 *   import { wordpress } from './adapter/adapter.mjs';
 *   export default wordpress( {
 *     product, baseUrl, targets, users, profiles, variants, variantLabel,
 *     resetCommand: [ 'bash', 'adapter/seed.sh' ],   // the project's reset, built on reset-skeleton/
 *     resetEnv: { WP_CLI: 'wp --path=/srv/site' },   // how seed.sh reaches WP-CLI on the target
 *     password: '<throwaway password seed.php sets>',
 *     jobHooks: [ 'myplugin_*' ],                    // scheduled hooks d.runJobs() runs
 *   } );
 *
 * Calls made through env.exec (async, never blocks the recorder), each with BASE_URL set:
 *   reset    <resetCommand> profile <profile> <variant>   last JSON line becomes d.state
 *   restore  <resetCommand> restore <defaultVariant>       after every story
 *   runJobs  <resetCommand> jobs <hook…>                  only when jobHooks is not empty
 *   versions <resetCommand> versions                       JSON line of { label: version }
 *
 * Any hook passed in `options` wins over the pack's own; every other option is passed through.
 * `config.extra.wordpress` keeps { resetCommand, resetEnv } for seedOp().
 */
import { loginWordPress } from './login.mjs';

const PACK_OPTIONS = [ 'resetCommand', 'resetEnv', 'password', 'jobHooks', 'restoreOp' ];

// One call of the project's reset script; returns its last JSON line or throws with the raw output.
async function runSeed( { resetCommand, resetEnv = {} }, env, args, { allowNoJson = false } = {} ) {
	const [ cmd, ...base ] = resetCommand;
	const { stdout, stderr } = await env.exec( cmd, [ ...base, ...args ], { env: resetEnv } );
	const json = env.lastJsonLine( stdout );
	if ( ! json && ! allowNoJson ) {
		const raw = ( stdout.trim() || stderr.trim() || '(no output)' ).split( '\n' ).slice( -15 ).join( '\n' );
		throw new Error( `${ resetCommand.join( ' ' ) } ${ args.join( ' ' ) } printed no JSON line:\n${ raw }` );
	}
	return json;
}

/**
 * Run a project op of the reset script from a story's prepare(), with the config's resetEnv and
 * the same identity check: `await seedOp( env, 'my-op', 'arg' )`. Returns the op's JSON line.
 */
export async function seedOp( env, ...args ) {
	const wp = env.config.extra && env.config.extra.wordpress;
	if ( ! wp ) {
		throw new Error( 'seedOp: the config was not built with wordpress()' );
	}
	env.assertTarget();
	return runSeed( wp, env, args );
}

export function wordpress( options = {} ) {
	const { resetCommand, resetEnv = {}, password, jobHooks = [], restoreOp = 'restore', ...rest } = options;
	if ( ! Array.isArray( resetCommand ) || ! resetCommand.length || ! resetCommand.every( ( a ) => typeof a === 'string' && a ) ) {
		throw new Error( 'wordpress(): resetCommand must be a non-empty array of strings, for example [ "bash", "adapter/seed.sh" ]' );
	}
	const shown = resetCommand.join( ' ' );
	const call = ( env, args, opts ) => runSeed( { resetCommand, resetEnv }, env, args, opts );

	const config = {
		ready: { busy: [ '.components-spinner', '[aria-busy="true"]' ] },
		...rest,
		// A non-object `extra` is left as it is, so config validation still reports it.
		extra: rest.extra === undefined || ( rest.extra && typeof rest.extra === 'object' && ! Array.isArray( rest.extra ) ) ? { ...rest.extra, wordpress: { resetCommand: [ ...resetCommand ], resetEnv: { ...resetEnv } } } : rest.extra,
		// --check shows the reset hook's source; name the real command next to the notes.
		resetNotes: `${ rest.resetNotes || 'Rebuilds the WordPress site from the reset script.' } Reset command: ${ shown } profile <profile> <variant>.`,

		async reset( profile, variant, env ) {
			env.assertTarget();
			return call( env, [ 'profile', profile, variant ?? '' ] );
		},

		async restore( env ) {
			env.assertTarget();
			await call( env, [ restoreOp, env.defaultVariant ?? '' ], { allowNoJson: true } );
		},

		async runJobs( env ) {
			await call( env, [ 'jobs', ...jobHooks ] );
		},

		async versions( env ) {
			return ( await call( env, [ 'versions' ] ) ) || {};
		},

		async login( context, user, env ) {
			const u = env.config.users[ user ] || {};
			await loginWordPress( context, env.baseUrl, { username: u.login || user, password: u.password || password } );
		},
	};
	// No job hooks: leave runJobs out, so d.runJobs() says the config has none.
	if ( ! jobHooks.length ) {
		delete config.runJobs;
	}
	for ( const hook of [ 'reset', 'restore', 'runJobs', 'versions', 'login' ] ) {
		if ( typeof rest[ hook ] === 'function' ) {
			config[ hook ] = rest[ hook ];
		}
	}
	for ( const k of PACK_OPTIONS ) {
		delete config[ k ];
	}
	return config;
}
