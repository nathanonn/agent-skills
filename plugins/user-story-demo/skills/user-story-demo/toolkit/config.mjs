/**
 * Locates the demos dir, the config and the release folder, and loads and validates
 * demo.config.mjs. Validation reports every problem at once, naming the field, before any
 * adapter function runs.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normaliseUrl, validateTargets } from './safety.mjs';

export const TOOLKIT_DIR = path.dirname( fileURLToPath( import.meta.url ) );
/** The toolkit lives at <demos dir>/_toolkit/, so the demos dir is its parent. */
export const DEMOS_DIR = path.dirname( TOOLKIT_DIR );

export const DEFAULTS = Object.freeze( {
	browser: { ignoreHTTPSErrors: false, bypassCSP: true, colorScheme: 'light', reducedMotion: 'no-preference', headless: true, launchArgs: [] },
	ready: { busy: [ '[aria-busy="true"]' ], settleMs: 300, timeoutMs: 15000 },
	viewport: { width: 1280, height: 800 },
	encode: { fps: 15, crf: 30, preset: 'slow', tune: 'animation', gop: 150 },
	pacing: { typeDelayMs: 45, titleCardMs: 2200, stepMs: 700, clickPauseMs: 600, holdMs: 1500, endCardMs: 2400, checkTimeoutMs: 8000 },
	output: { videoDir: 'videos' },
	budgets: { storyMB: 3, releaseMB: 60 },
	variantLabel: 'Variant',
} );

const KNOWN = new Set( [
	'product', 'baseUrl', 'targets', 'cdpUrl', 'browser', 'users', 'defaultUser', 'profiles', 'variants', 'defaultVariant',
	'variantLabel', 'resetNotes', 'login', 'reset', 'restore', 'versions', 'runJobs', 'ready', 'viewport', 'encode',
	'pacing', 'output', 'budgets', 'readRemoteFile', 'pageCss', 'initScript', 'extra',
] );
const BROWSER_KEYS = new Set( [ 'ignoreHTTPSErrors', 'bypassCSP', 'locale', 'timezoneId', 'colorScheme', 'reducedMotion', 'headless', 'launchArgs' ] );

/** Thrown when the config cannot be used; `problems` holds one message per field. */
export class ConfigError extends Error {
	constructor( problems, file ) {
		const head = file ? `${ path.relative( process.cwd(), file ) || file } has ${ problems.length } problem(s)` : 'cannot run';
		super( `${ head }:\n  - ${ problems.join( '\n  - ' ) }` );
		this.name = 'ConfigError';
		this.problems = problems;
		this.exitCode = 2;
	}
}

export function configPath() {
	return process.env.DEMO_CONFIG ? path.resolve( process.env.DEMO_CONFIG ) : path.join( DEMOS_DIR, 'demo.config.mjs' );
}

const isObj = ( v ) => v !== null && typeof v === 'object' && ! Array.isArray( v );
const isFn = ( v ) => typeof v === 'function';
const isNum = ( v ) => typeof v === 'number' && Number.isFinite( v ) && v >= 0;
const isStr = ( v ) => typeof v === 'string' && v.length > 0;

function checkNumbers( problems, name, value, keys ) {
	if ( value === undefined ) {
		return;
	}
	if ( ! isObj( value ) ) {
		problems.push( `${ name }: must be an object` );
		return;
	}
	for ( const k of keys ) {
		if ( value[ k ] !== undefined && ! isNum( value[ k ] ) ) {
			problems.push( `${ name }.${ k }: must be a non-negative number` );
		}
	}
}

/**
 * Validate a raw config object. Returns { problems, warnings }. `baseUrl` here is the effective
 * one (after the BASE_URL override).
 */
export function validateConfig( raw ) {
	const problems = [];
	const warnings = [];
	if ( ! isObj( raw ) ) {
		return { problems: [ 'default export: must be an object, or an async function returning one' ], warnings };
	}
	// The targets block first: without it nothing else matters.
	problems.push( ...validateTargets( raw.targets ) );
	if ( ! isStr( raw.product ) ) {
		problems.push( 'product: required, a non-empty string (shown on the title card)' );
	}
	if ( ! isStr( raw.baseUrl ) || ! normaliseUrl( raw.baseUrl ) ) {
		problems.push( `baseUrl: required, an absolute http(s) URL (got ${ JSON.stringify( raw.baseUrl ) })` );
	}
	if ( raw.cdpUrl !== undefined && raw.cdpUrl !== null && raw.cdpUrl !== '' && ! normaliseUrl( raw.cdpUrl ) ) {
		problems.push( `cdpUrl: must be an http(s) URL such as http://localhost:<port> (got ${ JSON.stringify( raw.cdpUrl ) })` );
	}
	if ( raw.browser !== undefined ) {
		if ( ! isObj( raw.browser ) ) {
			problems.push( 'browser: must be an object' );
		} else {
			for ( const k of Object.keys( raw.browser ) ) {
				if ( ! BROWSER_KEYS.has( k ) ) {
					warnings.push( `browser.${ k }: unknown key, ignored` );
				}
			}
			if ( raw.browser.launchArgs !== undefined && ! Array.isArray( raw.browser.launchArgs ) ) {
				problems.push( 'browser.launchArgs: must be a list of strings' );
			}
		}
	}
	if ( ! isObj( raw.users ) || Object.keys( raw.users ).length === 0 ) {
		problems.push( 'users: required, an object with at least one user, e.g. { owner: { role: "Team owner" } }' );
	} else {
		for ( const [ name, u ] of Object.entries( raw.users ) ) {
			if ( ! isObj( u ) ) {
				problems.push( `users.${ name }: must be an object` );
			} else if ( u.role !== undefined && typeof u.role !== 'string' ) {
				problems.push( `users.${ name }.role: must be a string` );
			}
		}
		if ( raw.defaultUser !== undefined && ! Object.hasOwn( raw.users, raw.defaultUser ) ) {
			problems.push( `defaultUser: ${ JSON.stringify( raw.defaultUser ) } is not a key of users` );
		}
	}
	if ( ! isObj( raw.profiles ) || Object.keys( raw.profiles ).length === 0 ) {
		problems.push( 'profiles: required, an object with at least one profile, e.g. { fresh: { description: "..." } }' );
	} else {
		for ( const [ name, p ] of Object.entries( raw.profiles ) ) {
			if ( ! isObj( p ) || ! isStr( p.description ) ) {
				problems.push( `profiles.${ name }.description: required, a string saying what state the profile creates` );
			}
		}
	}
	if ( raw.variants !== undefined ) {
		if ( ! isObj( raw.variants ) || Object.keys( raw.variants ).length === 0 ) {
			problems.push( 'variants: must be an object with at least one variant, or be left out' );
		} else {
			for ( const [ name, v ] of Object.entries( raw.variants ) ) {
				if ( ! isObj( v ) || ! isStr( v.label ) ) {
					problems.push( `variants.${ name }.label: required, a string` );
				}
			}
		}
	}
	if ( raw.defaultVariant !== undefined && ! ( isObj( raw.variants ) && Object.hasOwn( raw.variants, raw.defaultVariant ) ) ) {
		problems.push( `defaultVariant: ${ JSON.stringify( raw.defaultVariant ) } is not a key of variants` );
	}
	for ( const k of [ 'variantLabel', 'resetNotes', 'pageCss', 'initScript' ] ) {
		if ( raw[ k ] !== undefined && typeof raw[ k ] !== 'string' ) {
			problems.push( `${ k }: must be a string` );
		}
	}
	if ( ! isFn( raw.reset ) ) {
		problems.push( 'reset: required, async (profile, variant, env) => object | void' );
	}
	for ( const k of [ 'login', 'restore', 'versions', 'runJobs', 'readRemoteFile' ] ) {
		if ( raw[ k ] !== undefined && ! isFn( raw[ k ] ) ) {
			problems.push( `${ k }: must be an async function` );
		}
	}
	if ( raw.ready !== undefined ) {
		if ( ! isObj( raw.ready ) ) {
			problems.push( 'ready: must be an object' );
		} else {
			if ( raw.ready.busy !== undefined && ( ! Array.isArray( raw.ready.busy ) || raw.ready.busy.some( ( s ) => ! isStr( s ) ) ) ) {
				problems.push( 'ready.busy: must be a list of CSS selectors' );
			}
			checkNumbers( problems, 'ready', raw.ready, [ 'settleMs', 'timeoutMs' ] );
		}
	}
	if ( raw.viewport !== undefined && ! ( isObj( raw.viewport ) && raw.viewport.width > 0 && raw.viewport.height > 0 ) ) {
		problems.push( 'viewport: must be { width, height } in pixels' );
	}
	checkNumbers( problems, 'encode', raw.encode, [ 'fps', 'crf', 'gop' ] );
	checkNumbers( problems, 'pacing', raw.pacing, Object.keys( DEFAULTS.pacing ) );
	checkNumbers( problems, 'budgets', raw.budgets, [ 'storyMB', 'releaseMB' ] );
	if ( raw.output !== undefined && ! ( isObj( raw.output ) && ( raw.output.videoDir === undefined || isStr( raw.output.videoDir ) ) ) ) {
		problems.push( 'output: must be { videoDir?: string }' );
	}
	if ( raw.extra !== undefined && ! isObj( raw.extra ) ) {
		problems.push( 'extra: must be an object' );
	}
	for ( const k of Object.keys( raw ) ) {
		if ( ! KNOWN.has( k ) ) {
			warnings.push( `${ k }: unknown top-level field, ignored (typo?)` );
		}
	}
	return { problems, warnings };
}

/** Defaults filled in; the caller's object is not changed. */
export function withDefaults( raw ) {
	const c = { ...raw };
	for ( const k of [ 'browser', 'ready', 'viewport', 'encode', 'pacing', 'output', 'budgets' ] ) {
		c[ k ] = { ...DEFAULTS[ k ], ...( raw[ k ] || {} ) };
	}
	c.browser.launchArgs = [ ...( c.browser.launchArgs || [] ) ];
	c.ready.busy = [ ...c.ready.busy ];
	c.variantLabel = raw.variantLabel || DEFAULTS.variantLabel;
	c.defaultUser = raw.defaultUser || Object.keys( raw.users )[ 0 ];
	c.defaultVariant = raw.variants ? raw.defaultVariant || Object.keys( raw.variants )[ 0 ] : undefined;
	c.cdpUrl = process.env.CDP_URL || raw.cdpUrl || undefined;
	c.extra = raw.extra || {};
	return c;
}

/**
 * Import, validate and complete the config. Throws ConfigError (exit 2). Returns
 * { config, warnings, file }. The BASE_URL override is applied before validation, so the
 * override is what gets safety-checked.
 */
export async function loadConfig( file = configPath() ) {
	if ( ! existsSync( file ) ) {
		throw new ConfigError( [ `no config at ${ file } (copy the template to <demos dir>/demo.config.mjs, or set DEMO_CONFIG)` ], file );
	}
	let mod;
	try {
		mod = await import( pathToFileURL( file ).href );
	} catch ( e ) {
		throw new ConfigError( [ `could not import: ${ e.message.split( '\n' )[ 0 ] }` ], file );
	}
	let raw = mod.default;
	if ( isFn( raw ) ) {
		try {
			raw = await raw();
		} catch ( e ) {
			throw new ConfigError( [ `default export function threw: ${ e.message.split( '\n' )[ 0 ] }` ], file );
		}
	}
	if ( isObj( raw ) && process.env.BASE_URL ) {
		raw = { ...raw, baseUrl: process.env.BASE_URL };
	}
	const { problems, warnings } = validateConfig( raw );
	if ( problems.length ) {
		throw new ConfigError( problems, file );
	}
	return { config: withDefaults( raw ), warnings, file };
}

/* ------------------------------------------------------------- releases */

const NOT_RELEASES = new Set( [ '_toolkit', 'adapter', 'node_modules' ] );

/** Release folders: children of the demos dir holding scripts/ or stories/. */
export function listReleases( demosDir = DEMOS_DIR ) {
	if ( ! existsSync( demosDir ) ) {
		return [];
	}
	return readdirSync( demosDir, { withFileTypes: true } )
		.filter( ( e ) => e.isDirectory() && ! e.name.startsWith( '.' ) && ! NOT_RELEASES.has( e.name ) && path.join( demosDir, e.name ) !== TOOLKIT_DIR )
		.filter( ( e ) => existsSync( path.join( demosDir, e.name, 'scripts' ) ) || existsSync( path.join( demosDir, e.name, 'stories' ) ) )
		.map( ( e ) => e.name )
		// "Newest" = highest label in natural order (1.10 after 1.9); deterministic, unlike mtimes.
		.sort( ( a, b ) => a.localeCompare( b, 'en', { numeric: true } ) );
}

/**
 * The release to use: --release, else DEMO_RELEASE, else the newest release folder.
 * Returns { label, dir, source } or null when there is none.
 */
export function resolveRelease( argRelease, demosDir = DEMOS_DIR ) {
	const pick = argRelease || process.env.DEMO_RELEASE;
	if ( pick ) {
		const dir = path.join( demosDir, pick );
		return { label: pick, dir, source: argRelease ? '--release' : 'DEMO_RELEASE', exists: existsSync( dir ) };
	}
	const all = listReleases( demosDir );
	if ( ! all.length ) {
		return null;
	}
	const label = all[ all.length - 1 ];
	return { label, dir: path.join( demosDir, label ), source: 'newest release folder', exists: true };
}

/* -------------------------------------------------------------- stories */

const STORY_FILE = /^us-(\d{2,3})-[a-z0-9-]+\.mjs$/;

/** Story scripts of a release, sorted by numeric ID: [{ file, num, key }] (key "us-03"). */
export function listStoryScripts( releaseDir ) {
	const dir = path.join( releaseDir, 'scripts' );
	if ( ! existsSync( dir ) || ! statSync( dir ).isDirectory() ) {
		return [];
	}
	return readdirSync( dir )
		.map( ( name ) => ( { name, m: STORY_FILE.exec( name ) } ) )
		.filter( ( x ) => x.m )
		.map( ( x ) => ( { file: path.join( dir, x.name ), num: Number( x.m[ 1 ] ), key: `us-${ x.m[ 1 ] }` } ) )
		.sort( ( a, b ) => a.num - b.num );
}

/**
 * Resolve selectors (us-01, US-01, 01, 1, all) to story scripts. Throws ConfigError for an
 * unknown selector, so a typo never silently runs nothing.
 */
export function selectStories( releaseDir, selectors ) {
	const all = listStoryScripts( releaseDir );
	if ( selectors.includes( 'all' ) ) {
		return all;
	}
	const picked = [];
	const missing = [];
	for ( const sel of selectors ) {
		const m = /^(?:us-?)?(\d{1,3})$/i.exec( sel.trim() );
		const hit = m ? all.find( ( s ) => s.num === Number( m[ 1 ] ) ) : null;
		if ( ! hit ) {
			missing.push( sel );
		} else if ( ! picked.includes( hit ) ) {
			picked.push( hit );
		}
	}
	if ( missing.length ) {
		throw new ConfigError( missing.map( ( s ) => `story ${ JSON.stringify( s ) }: no matching scripts/us-NN-*.mjs in ${ releaseDir }` ) );
	}
	return picked;
}

/** Problems with one story's metadata against the config (exit 2 at run time). */
export function validateStory( story, config, key ) {
	const problems = [];
	if ( ! isObj( story ) ) {
		return [ `${ key }: the script must export \`story\`` ];
	}
	for ( const k of [ 'id', 'title', 'profile', 'video' ] ) {
		if ( ! isStr( story[ k ] ) ) {
			problems.push( `${ key }: story.${ k } is required` );
		}
	}
	if ( ! Array.isArray( story.expectations ) || story.expectations.length === 0 ) {
		problems.push( `${ key }: story.expectations must list at least one { id, label, text }` );
	}
	if ( story.profile && ! Object.hasOwn( config.profiles, story.profile ) ) {
		problems.push( `${ key }: story.profile ${ JSON.stringify( story.profile ) } is not in config.profiles` );
	}
	if ( config.variants ) {
		if ( ! story.variant ) {
			problems.push( `${ key }: story.variant is required (the config declares variants: ${ Object.keys( config.variants ).join( ', ' ) })` );
		} else if ( ! Object.hasOwn( config.variants, story.variant ) ) {
			problems.push( `${ key }: story.variant ${ JSON.stringify( story.variant ) } is not in config.variants` );
		}
	} else if ( story.variant ) {
		problems.push( `${ key }: story.variant is set but the config declares no variants` );
	}
	for ( const u of [ story.user, ...( story.users || [] ) ].filter( Boolean ) ) {
		if ( ! Object.hasOwn( config.users, u ) ) {
			problems.push( `${ key }: user ${ JSON.stringify( u ) } is not in config.users` );
		}
	}
	if ( ! story.loggedOut && ! isFn( config.login ) ) {
		problems.push( `${ key }: the config has no login hook, so every story must set loggedOut: true` );
	}
	if ( story.users && story.users.length && ! isFn( config.login ) ) {
		problems.push( `${ key }: story.users needs a login hook in the config` );
	}
	return problems;
}

/** The viewport a story records at. */
export const viewportOf = ( story, config ) => ( story && story.viewport ? { width: story.viewport.width, height: story.viewport.height } : { ...config.viewport } );
