/**
 * Helpers for adapters (demo.config.mjs and <demos dir>/adapter/): a non-blocking exec and the
 * JSON-line reader, plus the `env` object every hook receives.
 *
 * Everything here is async on purpose: the video encoder runs in the same Node process, and a
 * synchronous child process would freeze the recording.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTarget as assertTargetUrl } from './safety.mjs';

// Defaults the runner sets once the config is loaded, so a bare `exec` imported by an adapter
// behaves like `env.exec`: relative paths resolve against the demos dir, BASE_URL is set.
const kit = { cwd: path.dirname( path.dirname( fileURLToPath( import.meta.url ) ) ), baseUrl: undefined };

export function configureKit( { cwd, baseUrl } = {} ) {
	if ( cwd ) {
		kit.cwd = cwd;
	}
	if ( baseUrl ) {
		kit.baseUrl = baseUrl;
	}
}

/**
 * Run a command without blocking. Resolves { code, stdout, stderr }; rejects on a non-zero exit
 * (or a signal) unless opts.allowFail. The child gets BASE_URL so a reset script can verify its
 * own target.
 *
 * opts: cwd (default the config file's folder), env (extra variables), allowFail, input (stdin text),
 * timeoutMs (kill after), echo (stream the child's stderr to ours), baseUrl.
 */
export function exec( cmd, args = [], opts = {} ) {
	const baseUrl = opts.baseUrl || kit.baseUrl;
	const childEnv = { ...process.env, ...( opts.env || {} ) };
	if ( baseUrl ) {
		childEnv.BASE_URL = baseUrl;
	}
	return new Promise( ( resolve, reject ) => {
		let child;
		try {
			child = spawn( cmd, args, { cwd: opts.cwd || kit.cwd, env: childEnv, stdio: [ 'pipe', 'pipe', 'pipe' ] } );
		} catch ( e ) {
			reject( e );
			return;
		}
		let stdout = '';
		let stderr = '';
		let timer = null;
		child.stdout.setEncoding( 'utf8' );
		child.stderr.setEncoding( 'utf8' );
		child.stdout.on( 'data', ( d ) => ( stdout += d ) );
		child.stderr.on( 'data', ( d ) => {
			stderr += d;
			if ( opts.echo ) {
				process.stderr.write( d );
			}
		} );
		if ( opts.timeoutMs ) {
			timer = setTimeout( () => child.kill( 'SIGTERM' ), opts.timeoutMs );
		}
		child.on( 'error', ( e ) => {
			clearTimeout( timer );
			reject( new Error( `${ cmd }: ${ e.message }` ) );
		} );
		child.on( 'close', ( code, signal ) => {
			clearTimeout( timer );
			const result = { code: code ?? -1, stdout, stderr };
			if ( ( code === 0 && ! signal ) || opts.allowFail ) {
				resolve( result );
				return;
			}
			// Both streams: a wrapper (wp-env, docker) may print status on stderr while the
			// command's own error goes to stdout. Last 15 non-empty lines of each.
			const last = ( t ) => t.split( '\n' ).filter( ( l ) => l.trim() ).slice( -15 ).join( '\n' );
			const errTail = last( stderr );
			const outTail = last( stdout );
			const tail = errTail && outTail ? `stderr:\n${ errTail }\nstdout:\n${ outTail }` : errTail || outTail;
			const err = new Error( `${ [ cmd, ...args ].join( ' ' ) } exited ${ signal ? `on ${ signal }` : code }${ tail ? `:\n${ tail }` : '' }` );
			Object.assign( err, result );
			reject( err );
		} );
		if ( opts.input !== undefined ) {
			child.stdin.end( String( opts.input ) );
		} else {
			child.stdin.end();
		}
	} );
}

/** The parsed last line that starts with "{", or null (other output is ignored). */
export function lastJsonLine( text ) {
	const line = String( text || '' )
		.split( '\n' )
		.map( ( l ) => l.trim() )
		.filter( ( l ) => l.startsWith( '{' ) )
		.pop();
	if ( ! line ) {
		return null;
	}
	try {
		return JSON.parse( line );
	} catch ( e ) {
		return null;
	}
}

/**
 * The `env` handed to every adapter hook and to a story's prepare(). `state` is filled by reset
 * and prepare as the story run goes on.
 */
export function makeEnv( { config, baseUrl, release, cwd, state = {}, log } ) {
	const env = {
		baseUrl,
		release,
		product: config.product,
		config,
		state,
		defaultVariant: config.defaultVariant,
		log: log || ( ( msg ) => console.log( `  [adapter] ${ msg }` ) ),
		exec: ( cmd, args = [], opts = {} ) => exec( cmd, args, { cwd, ...opts, baseUrl } ),
		lastJsonLine,
		assertTarget: () => assertTargetUrl( baseUrl, config.targets ),
	};
	return env;
}
