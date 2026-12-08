#!/usr/bin/env node
/**
 * User-story demo runner.
 *
 *   node <demos dir>/_toolkit/run.mjs us-03            one story (us-03, US-03, 03 or 3)
 *   node <demos dir>/_toolkit/run.mjs us-01 us-04      several
 *   node <demos dir>/_toolkit/run.mjs all              every scripts/us-NN-*.mjs, by ID
 *   node <demos dir>/_toolkit/run.mjs --check          verify the setup (resets once, records nothing)
 *   node <demos dir>/_toolkit/run.mjs --lint | --report | --contact-sheet us-03
 *
 * Flags: --release <label>, --yes-target <origin>, --no-video, --help.
 * Env: BASE_URL, CDP_URL, VIDEO_DIR, DEMO_RELEASE, DEMO_CONFIG, PLAYWRIGHT_BROWSERS_PATH.
 *
 * Exit: 0 every expectation passed; 1 a check or step failed (MP4 still written); 2 environment,
 * config, safety, navigation guard, adapter hook or encoder problem. Several stories: the worst.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { configureKit, exec, makeEnv } from './adapter-kit.mjs';
import { ConfigError, DEMOS_DIR, TOOLKIT_DIR, loadConfig, resolveRelease, selectStories } from './config.mjs';
import { AdapterError, contextOptions, errorDetail, loginUser, openBrowser, playwrightInfo } from './record.mjs';
import * as review from './review.mjs';
import { runStory } from './run-story.mjs';
import { SafetyError, assertTarget, confirmTarget, describeReset, isConfirmed, originOf } from './safety.mjs';

const MB = 1024 * 1024;
const firstLine = ( e ) => String( ( e && e.message ) || e ).split( '\n' )[ 0 ];

const USAGE = `usage: node run.mjs <us-NN…|all> [--release <label>] [--yes-target <origin>] [--no-video]
       node run.mjs --check [--yes-target <origin>]
       node run.mjs --lint | --report | --contact-sheet <us-NN>   [--release <label>]
env:   BASE_URL, CDP_URL, VIDEO_DIR, DEMO_RELEASE, DEMO_CONFIG, PLAYWRIGHT_BROWSERS_PATH`;

function parseArgs( argv ) {
	const a = { selectors: [], check: false, lint: false, report: false, contactSheet: null, release: null, yesTarget: undefined, noVideo: false, help: false };
	const takesValue = { '--release': 'release', '--yes-target': 'yesTarget', '--contact-sheet': 'contactSheet' };
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[ i ];
		const [ flag, inline ] = arg.startsWith( '--' ) && arg.includes( '=' ) ? [ arg.slice( 0, arg.indexOf( '=' ) ), arg.slice( arg.indexOf( '=' ) + 1 ) ] : [ arg, undefined ];
		if ( takesValue[ flag ] ) {
			const value = inline ?? argv[ ++i ];
			if ( value === undefined || ( inline === undefined && value.startsWith( '--' ) ) ) {
				throw new Error( `${ flag } needs a value` );
			}
			a[ takesValue[ flag ] ] = value;
		} else if ( flag === '--check' ) {
			a.check = true;
		} else if ( flag === '--lint' ) {
			a.lint = true;
		} else if ( flag === '--report' ) {
			a.report = true;
		} else if ( flag === '--no-video' ) {
			a.noVideo = true;
		} else if ( flag === '--help' || flag === '-h' ) {
			a.help = true;
		} else if ( arg.startsWith( '-' ) ) {
			throw new Error( `unknown flag ${ arg }` );
		} else {
			a.selectors.push( arg );
		}
	}
	return a;
}

/* ---------------------------------------------------------------- preflight */

/**
 * Target answers HTTP; browser reachable or launchable; baseUrl opens in a throwaway page of that
 * browser; host ffmpeg; the pinned Playwright's ffmpeg build. Returns { browser, label, pw } or
 * throws an Error naming the failing item (exit 2).
 */
async function preflight( config, { noVideo } ) {
	const notes = [];
	const baseUrl = config.baseUrl;
	try {
		const res = await fetch( baseUrl, { redirect: 'manual', signal: AbortSignal.timeout( 10000 ) } );
		notes.push( `target HTTP ${ res.status }` );
	} catch ( e ) {
		throw new Error( `target does not answer at ${ baseUrl } within 10 s (${ ( e.cause && e.cause.code ) || firstLine( e ) }); start it first` );
	}

	const pw = playwrightInfo();
	if ( ! pw.installed ) {
		throw new Error( `Playwright is not installed in the toolkit: cd ${ TOOLKIT_DIR } && npm ci` );
	}
	const installHint = `cd ${ TOOLKIT_DIR } && npx playwright install chromium ffmpeg   (installs the builds Playwright ${ pw.version } needs)`;

	if ( config.cdpUrl ) {
		try {
			const res = await fetch( `${ config.cdpUrl.replace( /\/+$/, '' ) }/json/version`, { signal: AbortSignal.timeout( 10000 ) } );
			await res.json();
		} catch ( e ) {
			throw new Error( `no CDP browser answers at ${ config.cdpUrl }/json/version (${ ( e.cause && e.cause.code ) || firstLine( e ) })` );
		}
	}
	let handle;
	try {
		handle = await openBrowser( config );
	} catch ( e ) {
		throw new Error( `browser: ${ config.cdpUrl ? 'cannot connect over CDP' : 'cannot launch Chromium' }: ${ firstLine( e ) }${ config.cdpUrl ? '' : `\n  install it: ${ installHint }` }` );
	}
	notes.push( handle.label );

	// The browser's network is what matters: in CDP mode its localhost is not this machine's.
	const ctx = await handle.browser.newContext( contextOptions( config, config.viewport ) );
	try {
		const page = await ctx.newPage();
		await page.goto( baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 } );
		if ( page.url().startsWith( 'chrome-error:' ) ) {
			throw new Error( 'the browser showed an error page' );
		}
		notes.push( 'baseUrl opens in the browser' );
	} catch ( e ) {
		await handle.browser.close().catch( () => {} );
		const hint = config.cdpUrl ? ' (in CDP mode the target port must be reachable from the browser machine, not just from here)' : '';
		throw new Error( `baseUrl ${ baseUrl } did not open in the browser: ${ firstLine( e ) }${ hint }` );
	} finally {
		await ctx.close().catch( () => {} );
	}

	if ( noVideo ) {
		notes.push( 'ffmpeg checks skipped (--no-video)' );
	} else {
		try {
			await exec( 'ffmpeg', [ '-hide_banner', '-version' ], { cwd: process.cwd() } );
			notes.push( 'host ffmpeg' );
		} catch ( e ) {
			await handle.browser.close().catch( () => {} );
			throw new Error( 'host ffmpeg not found on PATH (it encodes the MP4); install ffmpeg' );
		}
		if ( ! pw.ffmpegPresent ) {
			await handle.browser.close().catch( () => {} );
			throw new Error( `Playwright ${ pw.version } needs its ffmpeg build ${ pw.ffmpegDir } (it writes the WebM), not found.\n  install it: ${ installHint }` );
		}
		notes.push( `Playwright ${ pw.version } ffmpeg-${ pw.ffmpegRevision }` );
	}
	return { ...handle, pw, notes };
}

/** App versions from the adapter (a failure is a warning) plus browser and Playwright. */
async function collectVersions( config, env, handle ) {
	let app = {};
	if ( typeof config.versions === 'function' ) {
		try {
			app = ( await config.versions( env ) ) || {};
		} catch ( e ) {
			console.warn( `WARNING: adapter.versions: ${ errorDetail( e ) }` );
		}
	}
	return { ...app, browser: handle.label, playwright: handle.pw.version };
}

const versionLine = ( v ) => Object.entries( v ).map( ( [ k, val ] ) => `${ k } ${ val }` ).join( ' · ' );

/* -------------------------------------------------------------------- check */

async function runCheck( { config, configFile, release, args } ) {
	const total = 9;
	let n = 0;
	const line = ( name, ok, detail ) => console.log( `[${ ++n }/${ total }] ${ name }: ${ ok ? 'ok' : 'FAIL' }${ detail ? ` - ${ detail }` : '' }` );
	line( 'config', true, path.relative( process.cwd(), configFile ) || configFile );

	const origin = originOf( config.baseUrl );
	try {
		assertTarget( config.baseUrl, config.targets );
		line( 'safety', true, `${ config.baseUrl } is on targets.urls` );
	} catch ( e ) {
		line( 'safety', false, e.message );
		return 2;
	}

	let handle;
	try {
		handle = await preflight( config, { noVideo: false } );
		line( 'preflight', true, handle.notes.join( '; ' ) );
	} catch ( e ) {
		line( 'preflight', false, e.message );
		return 2;
	}
	const env = makeEnv( { config, baseUrl: config.baseUrl, release: release ? release.label : '', cwd: path.dirname( configFile ) } );
	try {
		line( 'reset hook shown', true, 'what runs before every story:' );
		console.log( describeReset( config ).replace( /^/gm, '    ' ) );

		try {
			const via = await confirmTarget( { origin, yesTarget: args.yesTarget } );
			line( 'target confirmed', true, `${ origin } (${ via })` );
		} catch ( e ) {
			line( 'target confirmed', false, e.message );
			return 2;
		}

		const profile = Object.keys( config.profiles )[ 0 ];
		let resetDone = false;
		try {
			try {
				const state = await config.reset( profile, config.defaultVariant, env );
				resetDone = true;
				env.state = state && typeof state === 'object' ? state : {};
				line( 'reset', true, `profile ${ profile }${ config.defaultVariant ? `, ${ config.variantLabel.toLowerCase() } ${ config.defaultVariant }` : '' }` );
			} catch ( e ) {
				resetDone = true;
				throw new AdapterError( 'reset', e );
			}

			if ( typeof config.login === 'function' ) {
				const users = Object.keys( config.users );
				for ( const u of users ) {
					await loginUser( handle.browser, config, u, env );
				}
				line( 'login', true, users.join( ', ' ) );
			} else {
				line( 'login', true, 'no login hook; every story must be loggedOut' );
			}

			const versions = await collectVersions( config, env, handle );
			line( 'versions', true, versionLine( versions ) );
		} catch ( e ) {
			line( e instanceof AdapterError ? e.fn : 'check', false, e.message );
			if ( resetDone && typeof config.restore === 'function' ) {
				await config.restore( env ).catch( ( r ) => console.error( `adapter.restore: ${ errorDetail( r ) }` ) );
			}
			return 2;
		}

		try {
			if ( typeof config.restore === 'function' ) {
				await config.restore( env );
				line( 'restore', true, `default ${ config.variantLabel.toLowerCase() }: ${ config.defaultVariant ?? '(none)' }` );
			} else {
				line( 'restore', true, 'no restore hook (no-op)' );
			}
		} catch ( e ) {
			line( 'restore', false, `adapter.restore: ${ errorDetail( e ) }` );
			return 2;
		}
		console.log( 'Check passed.' );
		return 0;
	} finally {
		await handle.browser.close().catch( () => {} );
	}
}

/* -------------------------------------------------------------- story runs */

async function releaseBytes( dir ) {
	let total = 0;
	try {
		for ( const name of await readdir( dir ) ) {
			if ( name.endsWith( '.mp4' ) ) {
				total += ( await stat( path.join( dir, name ) ) ).size;
			}
		}
	} catch ( e ) {}
	return total;
}

async function runStories( { config, configFile, release, args } ) {
	const scripts = selectStories( release.dir, args.selectors );
	if ( ! scripts.length ) {
		console.error( `no story scripts in ${ path.join( release.dir, 'scripts' ) }` );
		return 2;
	}
	assertTarget( config.baseUrl, config.targets );
	let handle;
	try {
		handle = await preflight( config, { noVideo: args.noVideo } );
		console.log( `Preflight: ${ handle.notes.join( '; ' ) }` );
	} catch ( e ) {
		console.error( `Preflight failed: ${ e.message }` );
		return 2;
	}
	try {
		const origin = originOf( config.baseUrl );
		// Show what a reset does before the origin is confirmed (with or without --yes-target), as --check does.
		if ( ! ( await isConfirmed( origin ) ) ) {
			console.log( describeReset( config ) );
		}
		try {
			await confirmTarget( { origin, yesTarget: args.yesTarget } );
		} catch ( e ) {
			console.error( `Refused: ${ e.message }` );
			return 2;
		}
		// Versions come from the site as a story sees it: once, after the first reset of the run.
		let versions = null;
		const getVersions = async ( env ) => {
			if ( ! versions ) {
				versions = await collectVersions( config, env, handle );
				console.log( `Versions: ${ versionLine( versions ) }` );
			}
			return versions;
		};

		const getBrowser = async () => {
			if ( ! handle.browser.isConnected() ) {
				console.warn( '  (browser disconnected, opening it again)' );
				const fresh = await openBrowser( config );
				handle = { ...handle, ...fresh };
			}
			return handle.browser;
		};
		let worst = 0;
		const summary = [];
		for ( const script of scripts ) {
			const { code, key } = await runStory( {
				script,
				config,
				configDir: path.dirname( configFile ),
				baseUrl: config.baseUrl,
				release,
				getBrowser,
				getVersions,
				knownVersions: () => versions,
				noVideo: args.noVideo,
			} );
			summary.push( `${ path.basename( script.file, '.mjs' ) || key }: ${ code === 0 ? 'pass' : code === 1 ? 'FAIL' : `ERROR (${ code })` }` );
			worst = Math.max( worst, code );
		}
		if ( scripts.length > 1 ) {
			console.log( `\n${ summary.join( '\n' ) }` );
		}
		if ( ! args.noVideo ) {
			const dir = process.env.VIDEO_DIR ? path.resolve( process.env.VIDEO_DIR ) : path.resolve( release.dir, config.output.videoDir );
			const total = await releaseBytes( dir );
			if ( total > config.budgets.releaseMB * MB ) {
				console.warn( `WARNING: videos in ${ path.relative( process.cwd(), dir ) } total ${ ( total / MB ).toFixed( 1 ) } MB, over the release budget of ${ config.budgets.releaseMB } MB` );
			}
		}
		return worst;
	} finally {
		await handle.browser.close().catch( () => {} );
	}
}

/* --------------------------------------------------------------------- main */

async function main() {
	let args;
	try {
		args = parseArgs( process.argv.slice( 2 ) );
	} catch ( e ) {
		console.error( `${ e.message }\n${ USAGE }` );
		return 2;
	}
	if ( args.help ) {
		console.log( USAGE );
		return 0;
	}
	const reviewMode = args.lint || args.report || args.contactSheet;
	if ( ! args.check && ! reviewMode && ! args.selectors.length ) {
		console.error( USAGE );
		return 2;
	}
	// A late rejection from a hook a script never awaited must not kill the run mid-encode.
	process.on( 'unhandledRejection', ( e ) => console.warn( `  (unhandled rejection: ${ firstLine( e ) })` ) );

	let loaded;
	try {
		loaded = await loadConfig();
	} catch ( e ) {
		console.error( args.check ? `[1/9] config: FAIL - ${ e.message }` : e.message );
		return 2;
	}
	const { config, warnings, file: configFile } = loaded;
	for ( const w of warnings ) {
		console.warn( `WARNING: config ${ w }` );
	}
	configureKit( { cwd: path.dirname( configFile ), baseUrl: config.baseUrl } );

	const release = resolveRelease( args.release );
	if ( release ) {
		console.log( `Release: ${ release.label } (${ release.source })${ release.exists ? '' : ' - folder not found' }` );
	} else {
		console.log( `Release: none found in ${ DEMOS_DIR }` );
	}

	const ctx = { config, configFile, demosDir: DEMOS_DIR, toolkitDir: TOOLKIT_DIR, release, args };
	if ( args.lint ) {
		return review.lint( ctx );
	}
	if ( args.report ) {
		return review.report( ctx );
	}
	if ( args.contactSheet ) {
		return review.contactSheet( ctx, args.contactSheet );
	}
	if ( args.check ) {
		return runCheck( ctx );
	}
	if ( ! release || ! release.exists ) {
		console.error( 'no release folder to run; pass --release <label> or set DEMO_RELEASE' );
		return 2;
	}
	return runStories( ctx );
}

main()
	.then( ( code ) => process.exit( code ) )
	.catch( ( e ) => {
		if ( e instanceof SafetyError ) {
			console.error( `Refused: ${ e.message }` );
		} else if ( e instanceof ConfigError || e instanceof AdapterError ) {
			console.error( e.message );
		} else {
			console.error( `run.mjs: ${ e && e.stack ? e.stack : e }` );
		}
		process.exit( 2 );
	} );
