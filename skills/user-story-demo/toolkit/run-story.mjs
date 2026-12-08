/**
 * One story, start to finish: reset, prepare, record, restore (always), encode, report, and the
 * run record in <release>/.last-run/. Called by run.mjs once the config, safety and preflight
 * have passed.
 *
 * Exit codes: 0 every expectation passed; 1 a check or step failed (the MP4 is still written);
 * 2 environment, adapter hook, navigation guard or encoder problem.
 */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exec, makeEnv } from './adapter-kit.mjs';
import { validateStory } from './config.mjs';
import { AdapterError, cleanupTmp, errorDetail, failureReason, encodeLine, encodeMp4, probeDuration, recordStory } from './record.mjs';
import { assertTarget } from './safety.mjs';

const MB = 1024 * 1024;
const firstLine = ( e ) => String( ( e && e.message ) || e ).split( '\n' )[ 0 ];
const isObj = ( v ) => v !== null && typeof v === 'object' && ! Array.isArray( v );

async function hook( name, fn ) {
	try {
		return await fn();
	} catch ( e ) {
		throw e instanceof AdapterError ? e : new AdapterError( name, e );
	}
}

/** True when git tracks the file (false outside a repo or when git is missing). */
async function trackedByGit( file ) {
	try {
		const { code } = await exec( 'git', [ 'ls-files', '--error-unmatch', path.basename( file ) ], { cwd: path.dirname( file ), allowFail: true } );
		return code === 0;
	} catch ( e ) {
		return false;
	}
}

/** A shell word, quoted only when it needs it. */
const shellWord = ( w ) => ( /^[\w@%+=:,./-]+$/.test( w ) ? w : `'${ w.replace( /'/g, `'\\''` ) }'` );

/**
 * The command line this run was started with, as the user can paste it again from the same folder:
 * `node <runner path> <arguments>`, the path relative to the working directory when it lies inside
 * it, else absolute. Arguments only: environment variables (which may hold secrets) are left out.
 */
export function invokedCommand( argv = process.argv ) {
	const rel = argv[ 1 ] ? path.relative( process.cwd(), argv[ 1 ] ) : '';
	const runner = ! argv[ 1 ] ? 'run.mjs' : rel && ! rel.startsWith( '..' ) && ! path.isAbsolute( rel ) ? rel : argv[ 1 ];
	return [ 'node', runner.split( path.sep ).join( '/' ), ...argv.slice( 2 ) ].map( shellWord ).join( ' ' );
}

/** Where the run record goes: .last-run/ for real runs, .last-run/scratch/ for scratch runs. */
export function recordPath( releaseDir, key, scratch ) {
	return path.join( releaseDir, '.last-run', ...( scratch ? [ 'scratch' ] : [] ), `${ key }.json` );
}

/** Write a run record; a failure to write is only a warning. */
async function writeRecord( release, key, scratch, record ) {
	try {
		const file = recordPath( release.dir, key, scratch );
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, JSON.stringify( record, null, 2 ) + '\n' );
	} catch ( e ) {
		console.warn( `WARNING: could not write the run record: ${ firstLine( e ) }` );
	}
}

/**
 * The record for a script that never ran (it failed to import or to validate): status error, so a
 * stale pass record from an earlier run does not survive.
 */
async function writeErrorRecord( { key, mod, message, config, release, versions, scratch } ) {
	const story = mod && isObj( mod.story ) ? mod.story : null;
	const expectations = story && Array.isArray( story.expectations ) ? story.expectations.filter( ( e ) => isObj( e ) ) : [];
	await writeRecord( release, key, scratch, {
		id: story && story.id ? story.id : key.toUpperCase(),
		title: story && story.title ? story.title : key,
		status: 'error',
		exitCode: 2,
		checks: expectations.map( ( e ) => ( { id: e.id, label: e.label, text: e.text, status: 'not reached' } ) ),
		error: message,
		mp4: null,
		bytes: 0,
		durationSec: null,
		viewport: null,
		encode: null,
		versions,
		release: release.label,
		command: invokedCommand(),
		finishedAt: new Date().toISOString(),
		scratch,
	} );
}

/**
 * Run one story. `getBrowser()` returns a connected Playwright Browser. `getVersions( env )` returns
 * the run's versions, collected on the first call (right after a reset); `knownVersions()` returns
 * them when collected, else null.
 * Returns { code, key, id, record }.
 */
export async function runStory( { script, config, configDir, baseUrl, release, getBrowser, getVersions, knownVersions, noVideo } ) {
	let versions = knownVersions();
	const key = script.key;
	const releaseVideoDir = path.resolve( release.dir, config.output.videoDir );
	const outDir = process.env.VIDEO_DIR ? path.resolve( process.env.VIDEO_DIR ) : releaseVideoDir;
	// VIDEO_DIR pointing at the release's own video folder is not a scratch location.
	const ownFolder = Boolean( process.env.VIDEO_DIR ) && outDir === releaseVideoDir;
	const scratch = Boolean( noVideo || ( process.env.VIDEO_DIR && ! ownFolder ) );
	if ( ownFolder && ! noVideo ) {
		console.warn( `WARNING: VIDEO_DIR is the release's own video folder (${ path.relative( process.cwd(), outDir ) }), not a scratch location: this run replaces the release videos and its run record.` );
	}
	let mod;
	try {
		mod = await import( pathToFileURL( script.file ).href );
	} catch ( e ) {
		const message = `cannot load ${ script.file }: ${ firstLine( e ) }`;
		console.error( `\n== ${ key }: ${ message }` );
		await writeErrorRecord( { key, mod: null, message, config, release, versions, scratch } );
		return { code: 2, key, id: key.toUpperCase(), record: null };
	}
	const problems = validateStory( mod.story, config, key );
	if ( typeof mod.run !== 'function' ) {
		problems.push( `${ key }: the script must export run(d)` );
	}
	if ( problems.length ) {
		console.error( `\n== ${ key }: story problems:\n  - ${ problems.join( '\n  - ' ) }` );
		await writeErrorRecord( { key, mod, message: `story problems: ${ problems.join( '; ' ) }`, config, release, versions, scratch } );
		return { code: 2, key, id: mod.story && mod.story.id ? mod.story.id : key.toUpperCase(), record: null };
	}
	const { story } = mod;
	const variantPart = story.variant ? `${ config.variantLabel.toLowerCase() } ${ story.variant }, ` : '';
	console.log( `\n== ${ story.id } · ${ story.title } (${ variantPart }profile ${ story.profile })` );

	const target = path.join( outDir, story.video );
	if ( ! scratch && existsSync( target ) && ( await trackedByGit( target ) ) ) {
		console.warn( `WARNING: this run overwrites ${ path.relative( process.cwd(), target ) }, which git tracks. For a regression run set VIDEO_DIR to a scratch folder.` );
	}

	const env = makeEnv( { config, baseUrl, release: release.label, cwd: configDir } );
	const errors = [];
	let code = 0;
	let out = null;
	let resetStarted = false;
	try {
		// The identity check again, right before the first hook that changes data.
		assertTarget( baseUrl, config.targets );
		console.log( `Reset: profile ${ story.profile }${ story.variant ? `, ${ config.variantLabel.toLowerCase() } ${ story.variant }` : '' }` );
		resetStarted = true;
		const state = await hook( 'reset', () => config.reset( story.profile, story.variant, env ) );
		env.state = isObj( state ) ? { ...state } : {};
		versions = await getVersions( env );
		if ( typeof mod.prepare === 'function' ) {
			console.log( 'Prepare' );
			const extra = await hook( 'prepare', () => mod.prepare( env ) );
			if ( isObj( extra ) ) {
				Object.assign( env.state, extra );
			}
		}
		console.log( `Recording${ noVideo ? ' (--no-video: steps and checks only)' : '' }` );
		out = await recordStory( { mod, browser: await getBrowser(), config, env, release: release.label, releaseDir: release.dir, noVideo } );
		if ( ! noVideo && ! out.errorKind && ! out.titled ) {
			console.warn( `WARNING: ${ key } finished without calling d.titleCard(), so nothing was trimmed: the MP4 starts with the page load instead of the title card.` );
		}
	} catch ( e ) {
		errors.push( e instanceof AdapterError ? e.message : failureReason( e ) );
		code = 2;
	} finally {
		if ( resetStarted && typeof config.restore === 'function' ) {
			try {
				await config.restore( env );
				console.log( 'Restore: done' );
			} catch ( e ) {
				errors.push( `adapter.restore: ${ errorDetail( e ) }` );
				code = 2;
			}
		}
	}

	let mp4 = null;
	let bytes = 0;
	let durationSec = null;
	if ( out && out.webm && out.errorKind !== 'guard' ) {
		try {
			await mkdir( outDir, { recursive: true } );
			bytes = await encodeMp4( out.webm, target, out.trimAt, config.encode );
			mp4 = target;
			durationSec = await probeDuration( target );
		} catch ( e ) {
			errors.push( `encode: ${ firstLine( e ) }` );
			code = 2;
		}
	}
	if ( out ) {
		await cleanupTmp( out.tmpDir );
		if ( out.error ) {
			errors.unshift( out.error );
			code = Math.max( code, out.errorKind === 'guard' ? 2 : 1 );
		}
	}

	const checks = story.expectations.map( ( e ) => {
		const r = out ? out.results.get( e.id ) : null;
		return { id: e.id, label: e.label, text: e.text, status: r ? r.status : 'not reached', ...( r && r.reason ? { reason: r.reason } : {} ) };
	} );
	const passed = checks.filter( ( c ) => c.status === 'pass' ).length;
	if ( code === 0 && passed !== checks.length ) {
		code = 1;
	}

	console.log( `\nResults for ${ story.id }:` );
	for ( const c of checks ) {
		const label = c.status === 'pass' ? 'PASS' : c.status === 'fail' ? 'FAIL' : 'NOT REACHED';
		console.log( `  ${ label.padEnd( 11 ) } ${ c.id }  ${ c.text }${ c.reason ? `\n              -> ${ c.reason }` : '' }` );
	}
	for ( const e of errors ) {
		console.log( `  ERROR       ${ e }` );
	}
	const viewport = out ? out.viewport : null;
	if ( mp4 ) {
		console.log( `Video: ${ path.relative( process.cwd(), mp4 ) } (${ ( bytes / MB ).toFixed( 2 ) } MB, ${ durationSec ?? '?' } s, ${ encodeLine( config.encode, viewport ) })` );
		if ( bytes > config.budgets.storyMB * MB ) {
			console.warn( `WARNING: ${ story.video } is ${ ( bytes / MB ).toFixed( 2 ) } MB, over the story budget of ${ config.budgets.storyMB } MB` );
		}
	}
	const verdict = code === 0 ? 'PASS' : code === 1 ? 'FAIL' : 'ERROR';
	console.log( `${ verdict } ${ story.id }: ${ passed }/${ checks.length } expectations passed${ code === 2 ? ' (environment problem, exit 2)' : '' }` );

	const inRelease = mp4 && ! path.relative( release.dir, mp4 ).startsWith( '..' );
	const record = {
		id: story.id,
		title: story.title,
		status: code === 0 ? 'pass' : code === 1 ? 'fail' : 'error',
		exitCode: code,
		checks,
		...( errors.length ? { error: errors.join( '; ' ) } : {} ),
		mp4: mp4 ? ( inRelease ? path.relative( release.dir, mp4 ) : mp4 ) : null,
		bytes,
		durationSec,
		viewport,
		encode: viewport ? encodeLine( config.encode, viewport ) : null,
		versions,
		release: release.label,
		command: invokedCommand(),
		finishedAt: new Date().toISOString(),
		scratch,
	};
	await writeRecord( release, key, scratch, record );
	return { code, key, id: story.id, record };
}
