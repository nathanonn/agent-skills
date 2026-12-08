/**
 * Disposable-target safety: the targets block, URL matching, first-use confirmation and the
 * main-frame navigation guard. Nothing here calls adapter code; the runner calls these first.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

/** Thrown for every safety refusal; the runner turns it into exit 2. */
export class SafetyError extends Error {
	constructor( message ) {
		super( message );
		this.name = 'SafetyError';
		this.exitCode = 2;
	}
}

const DEFAULT_PORTS = { 'http:': '80', 'https:': '443' };

/**
 * Normalise a URL for comparison: lowercase scheme and host, default port dropped, path without
 * a trailing slash. Returns null for anything that is not an absolute http(s) URL.
 */
export function normaliseUrl( value ) {
	let u;
	try {
		u = new URL( String( value ) );
	} catch ( e ) {
		return null;
	}
	if ( u.protocol !== 'http:' && u.protocol !== 'https:' ) {
		return null;
	}
	const port = u.port && u.port !== DEFAULT_PORTS[ u.protocol ] ? `:${ u.port }` : '';
	const origin = `${ u.protocol }//${ u.hostname.toLowerCase() }${ port }`;
	const p = u.pathname.replace( /\/+$/, '' );
	return { origin, path: p };
}

/** The normalised origin of a URL, or null. This is the key for confirmations and --yes-target. */
export function originOf( value ) {
	const n = normaliseUrl( value );
	return n ? n.origin : null;
}

/**
 * True when `url` lies on one of `entries`: same normalised origin and, when the entry has a path,
 * the URL's path equals it or continues it after a "/" (so /app matches /app/x, never /apple).
 */
export function matchesTarget( url, entries ) {
	const n = normaliseUrl( url );
	if ( ! n ) {
		return false;
	}
	return ( entries || [] ).some( ( entry ) => {
		const e = normaliseUrl( entry );
		if ( ! e || e.origin !== n.origin ) {
			return false;
		}
		return ! e.path || n.path === e.path || n.path.startsWith( e.path + '/' );
	} );
}

/** Problems with the targets block, one message per problem (empty when fine). */
export function validateTargets( targets ) {
	const problems = [];
	if ( ! targets || typeof targets !== 'object' || Array.isArray( targets ) ) {
		problems.push( 'targets: required, { disposable: true, urls: [...] } naming the disposable target' );
		return problems;
	}
	if ( targets.disposable !== true ) {
		problems.push( 'targets.disposable: must be true; point the config only at a target that holds nothing worth keeping' );
	}
	if ( ! Array.isArray( targets.urls ) || targets.urls.length === 0 ) {
		problems.push( 'targets.urls: must be a non-empty list of http(s) URLs' );
	} else {
		targets.urls.forEach( ( u, i ) => {
			if ( ! normaliseUrl( u ) ) {
				problems.push( `targets.urls[${ i }]: ${ JSON.stringify( u ) } is not an absolute http(s) URL` );
			}
		} );
	}
	if ( targets.allowNavigate !== undefined ) {
		if ( ! Array.isArray( targets.allowNavigate ) ) {
			problems.push( 'targets.allowNavigate: must be a list of http(s) URLs' );
		} else {
			targets.allowNavigate.forEach( ( u, i ) => {
				if ( ! normaliseUrl( u ) ) {
					problems.push( `targets.allowNavigate[${ i }]: ${ JSON.stringify( u ) } is not an absolute http(s) URL` );
				}
			} );
		}
	}
	return problems;
}

/** Throws a SafetyError unless baseUrl is on targets.urls. */
export function assertTarget( baseUrl, targets ) {
	const problems = validateTargets( targets );
	if ( problems.length ) {
		throw new SafetyError( problems.join( '\n' ) );
	}
	if ( ! matchesTarget( baseUrl, targets.urls ) ) {
		throw new SafetyError(
			`refusing ${ baseUrl }: it is not on targets.urls (${ targets.urls.join( ', ' ) }). ` +
				'Only a disposable target listed in demo.config.mjs may be driven or reset.'
		);
	}
}

/* ------------------------------------------------------------- confirmation */

// Per machine, beside the toolkit copy (gitignored), so a re-copy of the toolkit keeps it.
export const CONFIRMED_FILE = path.join( path.dirname( fileURLToPath( import.meta.url ) ), '.confirmed-targets.json' );

async function readConfirmed() {
	try {
		return JSON.parse( await readFile( CONFIRMED_FILE, 'utf8' ) ) || {};
	} catch ( e ) {
		return {};
	}
}

export async function isConfirmed( origin ) {
	return Boolean( ( await readConfirmed() )[ origin ] );
}

async function storeConfirmed( origin, via ) {
	const all = await readConfirmed();
	all[ origin ] = { confirmedAt: new Date().toISOString(), via };
	await writeFile( CONFIRMED_FILE, JSON.stringify( all, null, 2 ) + '\n' );
}

/**
 * What the user sees before confirming. A reset hook is code, not a command line, so its source
 * (first lines) stands in for "the exact reset command", next to resetNotes.
 */
export function describeReset( config ) {
	const src = typeof config.reset === 'function' ? config.reset.toString().split( '\n' ) : [ '(none)' ];
	const shown = src.slice( 0, 15 ).map( ( l ) => '    ' + l );
	if ( src.length > 15 ) {
		shown.push( `    … (${ src.length - 15 } more lines in demo.config.mjs)` );
	}
	return [
		'Reset hook (demo.config.mjs `reset`), run before every story:',
		...shown,
		`What it deletes (resetNotes): ${ config.resetNotes || '(not given; add resetNotes to the config)' }`,
	].join( '\n' );
}

function ask( question ) {
	const rl = readline.createInterface( { input: process.stdin, output: process.stdout } );
	return new Promise( ( resolve ) =>
		rl.question( question, ( answer ) => {
			rl.close();
			resolve( answer );
		} )
	);
}

/**
 * First-use confirmation for an origin. Returns how it was confirmed: 'stored', 'tty' or
 * '--yes-target'. Throws a SafetyError when it cannot be confirmed.
 */
export async function confirmTarget( { origin, yesTarget, print = console.log } ) {
	if ( yesTarget !== undefined && yesTarget !== null ) {
		if ( yesTarget !== origin ) {
			throw new SafetyError( `--yes-target ${ JSON.stringify( yesTarget ) } does not equal the target origin ${ origin } exactly; refused` );
		}
		if ( ! ( await isConfirmed( origin ) ) ) {
			await storeConfirmed( origin, '--yes-target' );
		}
		return '--yes-target';
	}
	if ( await isConfirmed( origin ) ) {
		return 'stored';
	}
	if ( ! process.stdin.isTTY || ! process.stdout.isTTY ) {
		throw new SafetyError( `target ${ origin } is not confirmed as disposable on this machine: ask the user, then rerun with --yes-target ${ origin }` );
	}
	print( `\nFirst use of ${ origin } on this machine. Every story run resets it with the hook above.` );
	const answer = await ask( `Does ${ origin } hold nothing worth keeping, so it may be reset at will? Type "yes" to confirm: ` );
	if ( answer.trim().toLowerCase() !== 'yes' ) {
		throw new SafetyError( `target ${ origin } not confirmed; nothing was reset` );
	}
	await storeConfirmed( origin, 'tty' );
	return 'tty';
}

/* --------------------------------------------------------- navigation guard */

/**
 * Watch the page's main frame. A navigation outside urls ∪ allowNavigate (about:blank excepted),
 * or to a browser error page, calls onViolation(message) once.
 */
export function armNavigationGuard( page, targets, onViolation ) {
	const allowed = [ ...( targets.urls || [] ), ...( targets.allowNavigate || [] ) ];
	let fired = false;
	const handler = ( frame ) => {
		if ( fired || frame !== page.mainFrame() ) {
			return;
		}
		const url = frame.url();
		if ( url === 'about:blank' || url === '' ) {
			return;
		}
		let message = null;
		if ( url.startsWith( 'chrome-error:' ) ) {
			message = 'navigation guard: the browser showed an error page (a page did not load; is the target reachable from the browser?)';
		} else if ( ! matchesTarget( url, allowed ) ) {
			message = `navigation guard: the page went to ${ url }, outside targets.urls and targets.allowNavigate (${ allowed.join( ', ' ) })`;
		}
		if ( message ) {
			fired = true;
			onViolation( message );
		}
	};
	page.on( 'framenavigated', handler );
	return () => page.off( 'framenavigated', handler );
}
