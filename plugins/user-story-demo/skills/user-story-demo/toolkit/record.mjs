/**
 * The recorder: Playwright loading, browser launch or CDP connection, login contexts, the Demo
 * object story scripts drive, the `t` assertion helpers, and the MP4 encode.
 *
 * Recording uses `recordVideo` on a fresh context. Playwright writes a WebM to a temp dir outside
 * the repo with its own ffmpeg build (on the machine running Node, also in CDP mode); the host
 * ffmpeg then encodes the MP4 and the WebM is deleted.
 *
 * Nothing here may block the event loop while a story records: the screencast frames arrive in
 * this process, and a synchronous call freezes the video.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { exec } from './adapter-kit.mjs';
import { viewportOf } from './config.mjs';
import { setDownloadContext, readDownload } from './download.mjs';
import { OVERLAY_NAMES, esc, overlayInit } from './overlay.mjs';
import { armNavigationGuard } from './safety.mjs';

const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const firstLine = ( e ) => String( ( e && e.message ) || e ).split( '\n' )[ 0 ];

/**
 * An error's first line plus the last `maxLines` non-empty lines after it, indented. exec() puts a
 * failed command's output after the first line, so this keeps the real cause in sight.
 */
export function errorDetail( e, maxLines = 30 ) {
	const lines = String( ( e && e.message ) || e ).split( '\n' );
	const rest = lines
		.slice( 1 )
		.map( ( l ) => l.trimEnd() )
		.filter( ( l ) => l.trim() )
		.slice( -maxLines );
	return rest.length ? `${ lines[ 0 ] }\n${ rest.map( ( l ) => `    ${ l }` ).join( '\n' ) }` : lines[ 0 ];
}

/** errorDetail() for a failed command or adapter hook (Playwright errors keep their first line). */
export function failureReason( e ) {
	const fromCommand = e && ( typeof e.stdout === 'string' || /^adapter\./.test( String( e.message ) ) );
	return fromCommand ? errorDetail( e ) : firstLine( e );
}

/** An adapter hook failed; the runner prints `adapter.<fn>: <message>` (with the command's output) and exits 2. */
export class AdapterError extends Error {
	constructor( fn, cause ) {
		super( `adapter.${ fn }: ${ errorDetail( cause ) }` );
		this.name = 'AdapterError';
		this.fn = fn;
		this.exitCode = 2;
	}
}

/* --------------------------------------------------------------- playwright */

/** Where Playwright keeps browsers and its ffmpeg build. */
export function browsersPath() {
	if ( process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0' ) {
		return process.env.PLAYWRIGHT_BROWSERS_PATH;
	}
	if ( process.platform === 'darwin' ) {
		return path.join( os.homedir(), 'Library/Caches/ms-playwright' );
	}
	if ( process.platform === 'win32' ) {
		return path.join( process.env.LOCALAPPDATA || path.join( os.homedir(), 'AppData/Local' ), 'ms-playwright' );
	}
	return path.join( os.homedir(), '.cache/ms-playwright' );
}

/**
 * The pinned Playwright as installed in the toolkit: version and the ffmpeg build it needs.
 * { installed, version, ffmpegRevision, ffmpegDir, ffmpegPresent, chromiumRevision, browsersPath }.
 */
export function playwrightInfo() {
	const req = createRequire( import.meta.url );
	let corePkgFile;
	try {
		const pwReq = createRequire( req.resolve( 'playwright/package.json' ) );
		corePkgFile = pwReq.resolve( 'playwright-core/package.json' );
	} catch ( e ) {
		return { installed: false, browsersPath: browsersPath() };
	}
	const core = path.dirname( corePkgFile );
	const version = JSON.parse( readFileSync( corePkgFile, 'utf8' ) ).version;
	const browsers = JSON.parse( readFileSync( path.join( core, 'browsers.json' ), 'utf8' ) ).browsers;
	const ffmpeg = browsers.find( ( b ) => b.name === 'ffmpeg' );
	const chromium = browsers.find( ( b ) => b.name === 'chromium' );
	const bp = browsersPath();
	const ffmpegDir = ffmpeg ? path.join( bp, `ffmpeg-${ ffmpeg.revision }` ) : null;
	return {
		installed: true,
		version,
		ffmpegRevision: ffmpeg ? ffmpeg.revision : null,
		ffmpegDir,
		ffmpegPresent: Boolean( ffmpegDir && existsSync( ffmpegDir ) ),
		chromiumRevision: chromium ? chromium.revision : null,
		browsersPath: bp,
	};
}

/** The toolkit's own Playwright (stories never import it; they get everything from `d`). */
export async function loadPlaywright() {
	try {
		return await import( 'playwright' );
	} catch ( e ) {
		throw new Error( `Playwright is not installed in the toolkit: run \`npm ci\` in ${ path.dirname( new URL( import.meta.url ).pathname ) } (${ firstLine( e ) })` );
	}
}

/**
 * Launch Chromium locally, or connect over CDP when config.cdpUrl (or CDP_URL) is set.
 * Returns { browser, mode: 'local' | 'cdp', label }.
 */
export async function openBrowser( config ) {
	const { chromium } = await loadPlaywright();
	if ( config.cdpUrl ) {
		const browser = await chromium.connectOverCDP( config.cdpUrl, { timeout: 30000 } );
		return { browser, mode: 'cdp', label: `Chromium ${ browser.version() } (CDP ${ config.cdpUrl })` };
	}
	const browser = await chromium.launch( { headless: config.browser.headless !== false, args: config.browser.launchArgs } );
	return { browser, mode: 'local', label: `Chromium ${ browser.version() } (local launch)` };
}

/** Context options from the config's browser block (login and recorded contexts alike). */
export function contextOptions( config, viewport ) {
	const b = config.browser;
	const o = {
		viewport,
		ignoreHTTPSErrors: Boolean( b.ignoreHTTPSErrors ),
		bypassCSP: b.bypassCSP !== false,
		colorScheme: b.colorScheme,
		reducedMotion: b.reducedMotion,
	};
	if ( b.locale ) {
		o.locale = b.locale;
	}
	if ( b.timezoneId ) {
		o.timezoneId = b.timezoneId;
	}
	return o;
}

/**
 * Log one user in, in a fresh unrecorded context, and keep its state.
 * Returns { storageState, initScript }. Throws AdapterError('login').
 */
export async function loginUser( browser, config, user, env, viewport ) {
	const ctx = await browser.newContext( contextOptions( config, viewport || config.viewport ) );
	try {
		const out = await config.login( ctx, user, env );
		return { storageState: await ctx.storageState(), initScript: out && typeof out.initScript === 'string' ? out.initScript : null };
	} catch ( e ) {
		throw new AdapterError( 'login', `${ user }: ${ errorDetail( e ) }` );
	} finally {
		await ctx.close().catch( () => {} );
	}
}

/* ----------------------------------------------------------------- encoding */

/** Encode the WebM to MP4 (H.264, yuv420p, faststart, no audio), dropping the first `trim` s. */
export async function encodeMp4( webm, mp4, trim, encode ) {
	const args = [
		'-y', '-loglevel', 'error',
		'-i', webm,
		...( trim > 0 ? [ '-ss', trim.toFixed( 2 ) ] : [] ),
		'-vf', `fps=${ encode.fps }`,
		'-c:v', 'libx264', '-preset', encode.preset, '-tune', encode.tune, '-crf', String( encode.crf ),
		'-g', String( encode.gop ),
		'-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
		mp4,
	];
	await exec( 'ffmpeg', args, { cwd: process.cwd() } );
	return ( await stat( mp4 ) ).size;
}

/** Duration in seconds from ffprobe, or null when ffprobe is missing. */
export async function probeDuration( file ) {
	try {
		const { stdout } = await exec( 'ffprobe', [ '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file ], { cwd: process.cwd() } );
		const n = parseFloat( stdout.trim() );
		return Number.isFinite( n ) ? Math.round( n * 10 ) / 10 : null;
	} catch ( e ) {
		return null;
	}
}

export const encodeLine = ( encode, viewport ) => `${ viewport.width }x${ viewport.height }, H.264 CRF ${ encode.crf } preset ${ encode.preset } tune ${ encode.tune }, ${ encode.fps } fps, GOP ${ encode.gop }, yuv420p, no audio`;

/* -------------------------------------------------------------------- checks */

async function textOf( locator ) {
	const t = await locator.first().innerText( { timeout: 2000 } );
	return t.replace( /\s+/g, ' ' ).trim();
}

function matches( actual, expected, mode ) {
	if ( expected instanceof RegExp ) {
		return expected.test( actual );
	}
	if ( mode === 'startsWith' ) {
		return actual.startsWith( expected );
	}
	if ( mode === 'contains' ) {
		return actual.includes( expected );
	}
	return actual === expected;
}

/** Polls every 200 ms until ok() holds or `timeout` ms pass, then throws with the last value. */
async function poll( what, get, ok, describe, timeout ) {
	const end = Date.now() + timeout;
	let last;
	let error;
	for ( ;; ) {
		try {
			last = await get();
			error = null;
			if ( ok( last ) ) {
				return last;
			}
		} catch ( e ) {
			error = e;
		}
		if ( Date.now() > end ) {
			const got = error ? `error: ${ firstLine( error ) }` : JSON.stringify( last );
			throw new Error( `${ what }: expected ${ describe }, got ${ got }` );
		}
		await sleep( 200 );
	}
}

/** Assertion helpers handed to each check; the polling ones wait up to `checkTimeoutMs`. */
export function makeT( checkTimeoutMs = 8000 ) {
	return {
		/** Text equals (or mode 'startsWith' / 'contains', or a RegExp). Returns the actual text. */
		text: ( what, locator, expected, { mode = 'exact', timeout = checkTimeoutMs } = {} ) =>
			poll( what, () => textOf( locator ), ( v ) => matches( v, expected, mode ), `${ mode === 'exact' ? '' : mode + ' ' }${ JSON.stringify( expected instanceof RegExp ? String( expected ) : expected ) }`, timeout ),
		value: ( what, locator, expected, { timeout = checkTimeoutMs } = {} ) =>
			poll( what, () => locator.first().inputValue( { timeout: 2000 } ), ( v ) => v === expected, JSON.stringify( expected ), timeout ),
		count: ( what, locator, expected, { timeout = checkTimeoutMs } = {} ) =>
			poll( what, () => locator.count(), ( v ) => v === expected, String( expected ), timeout ),
		attr: ( what, locator, name, expected, { timeout = checkTimeoutMs } = {} ) =>
			poll( what, () => locator.first().getAttribute( name, { timeout: 2000 } ), ( v ) => v === expected, `${ name }=${ JSON.stringify( expected ) }`, timeout ),
		visible: ( what, locator, { timeout = checkTimeoutMs } = {} ) =>
			poll( what, () => locator.first().isVisible(), ( v ) => v === true, 'visible', timeout ),
		/** Any value: polls get() until ok(value) holds and returns that value; `expected` names it in the error. */
		poll: ( what, get, ok, { timeout = checkTimeoutMs, expected = 'a value that passes the check' } = {} ) => poll( what, get, ok, expected, timeout ),
		/** A plain value check (no polling). */
		equal( what, actual, expected ) {
			if ( actual !== expected ) {
				throw new Error( `${ what }: expected ${ JSON.stringify( expected ) }, got ${ JSON.stringify( actual ) }` );
			}
			return actual;
		},
		ok( what, cond, detail = '' ) {
			if ( ! cond ) {
				throw new Error( `${ what }${ detail ? ': ' + detail : '' }` );
			}
		},
	};
}

export const t = makeT();

/* ---------------------------------------------------------------------- Demo */

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.json': 'application/json', '.csv': 'text/csv', '.txt': 'text/plain', '.md': 'text/markdown', '.html': 'text/html', '.xml': 'application/xml', '.zip': 'application/zip' };

/** Wraps a user's login initScript so it runs only while that user is the active one. */
function userInitScript( name, first, script ) {
	return `(() => { let u; try { u = (JSON.parse(window.sessionStorage.getItem(${ JSON.stringify( OVERLAY_NAMES.stateKey ) })) || {}).user; } catch (e) {} if ((u || ${ JSON.stringify( first ) }) !== ${ JSON.stringify( name ) }) { return; }\n${ script }\n})();`;
}

/** What a story script drives. */
export class Demo {
	constructor( { page, context, story, config, env, release, releaseDir, results, viewport, logins, users } ) {
		this.page = page;
		this.context = context;
		this.story = story;
		this.config = Object.freeze( { ...config } );
		this.env = env;
		this.state = env.state;
		this.release = release;
		this.results = results;
		this.viewport = viewport;
		this.base = env.baseUrl.replace( /\/+$/, '' );
		this.t = makeT( config.pacing.checkTimeoutMs );
		this.pacing = config.pacing;
		this.fixturesDir = path.join( releaseDir, 'scripts', 'fixtures' );
		this.logins = logins;
		this.users = users;
		this.trimAt = 0;
		this.titled = false;
		this.startedAt = Date.now();
		this.currentStep = undefined;
		this.captionPinned = false;
		this.mouse = null;
		this._pending = null;
	}

	/* An event (new tab, navigation guard) cannot throw into the script, so it parks an error
	   that the next d.* call raises. */
	_fail( message, kind ) {
		if ( ! this._pending ) {
			this._pending = { message, kind };
		}
	}

	_raise() {
		if ( this._pending ) {
			throw new Error( this._pending.message );
		}
	}

	url( p ) {
		return /^https?:\/\//i.test( p ) ? p : `${ this.base }${ p.startsWith( '/' ) ? '' : '/' }${ p }`;
	}

	pause( ms ) {
		return sleep( ms );
	}

	async _overlay( fn, ...args ) {
		return this.page.evaluate( ( [ g, name, a ] ) => window[ g ] && window[ g ][ name ]( ...a ), [ OVERLAY_NAMES.global, fn, args ] ).catch( () => {} );
	}

	/** Low-level overlay call. `captionTop` here also pins the caption, like d.captionTop(). */
	async overlay( fn, ...args ) {
		if ( fn === 'captionTop' ) {
			this.captionPinned = Boolean( args[ 0 ] );
		}
		return this._overlay( fn, ...args );
	}

	/** Pin the caption to the top (true) or release it to the bottom (false). */
	async captionTop( on ) {
		return this.overlay( 'captionTop', Boolean( on ) );
	}

	/** Wait until no visible element matches ready.busy and every `present` selector exists. */
	async settle( extra = this.config.ready.settleMs, { present = [] } = {} ) {
		this._raise();
		const { busy, timeoutMs } = this.config.ready;
		await this.page
			.waitForFunction(
				( [ busySel, presentSel ] ) => {
					const shown = ( el ) => {
						const r = el.getBoundingClientRect();
						const visible = typeof el.checkVisibility === 'function' ? el.checkVisibility( { visibilityProperty: true } ) : getComputedStyle( el ).visibility !== 'hidden';
						return visible && r.width > 0 && r.height > 0;
					};
					for ( const sel of busySel ) {
						for ( const el of document.querySelectorAll( sel ) ) {
							if ( shown( el ) ) {
								return false;
							}
						}
					}
					return presentSel.every( ( sel ) => document.querySelector( sel ) );
				},
				[ busy, present ],
				{ timeout: timeoutMs, polling: 100 }
			)
			.catch( ( e ) => {
				this._raise();
				console.warn( `  (page still busy after ${ timeoutMs } ms, continuing: ${ firstLine( e ) })` );
			} );
		await sleep( extra );
	}

	async goto( p, { settle = true } = {} ) {
		this._raise();
		await this.page.goto( this.url( p ), { waitUntil: 'domcontentloaded', timeout: 60000 } );
		await this.page.waitForLoadState( 'load', { timeout: 30000 } ).catch( () => {} );
		this._raise();
		await this._overlay( 'ready' );
		if ( settle ) {
			await this.settle();
		}
	}

	/** Title card over the current screen; everything recorded before it is trimmed. */
	async titleCard( ms = this.pacing.titleCardMs ) {
		this._raise();
		const s = this.story;
		const c = this.config;
		let variant = null;
		if ( c.variants ) {
			variant = `${ c.variantLabel }: ${ s.appliesToAll ? 'all' : c.variants[ s.variant ] ? c.variants[ s.variant ].label : s.variant }`;
		}
		const line = [ variant, `starting state: ${ s.profile }`, `${ c.product } ${ this.release }` ].filter( Boolean ).map( esc ).join( ' · ' );
		await this._overlay( 'card', `<span class="id">${ esc( s.id ) }</span><h1>${ esc( s.title ) }</h1><p>${ line }</p>` );
		await sleep( 450 ); // fade-in done
		this.titled = true;
		this.trimAt = ( Date.now() - this.startedAt ) / 1000 - 0.35;
		await sleep( ms );
		await this._overlay( 'card', null );
		await sleep( 450 );
	}

	/** "Step n · text" caption, at the bottom unless the caption is pinned to the top. */
	async step( n, text, ms = this.pacing.stepMs ) {
		this._raise();
		console.log( `  step ${ n }: ${ text }` );
		this.currentStep = n;
		await this._overlay( 'caption', `<b>Step ${ esc( n ) }</b> · ${ esc( text ) }`, this.captionPinned );
		await sleep( ms );
	}

	/** A caption with no step number. */
	async caption( text, ms = 600 ) {
		this._raise();
		await this._overlay( 'caption', esc( text ), this.captionPinned );
		await sleep( ms );
	}

	async _glide( box, { dx = 0.5, dy = 0.5 } = {} ) {
		const x = Math.round( box.x + box.width * dx );
		const y = Math.round( box.y + box.height * dy );
		const from = this.mouse || { x: this.viewport.width / 2, y: this.viewport.height / 2 };
		const ms = Math.round( Math.min( 900, Math.max( 350, Math.hypot( x - from.x, y - from.y ) * 0.9 ) ) );
		// Keep the caption clear of a target near the bottom, unless the script pinned it.
		if ( ! this.captionPinned ) {
			await this._overlay( 'captionTop', box.y + box.height > this.viewport.height - 120 );
		}
		await this._overlay( 'cursor', x, y, ms );
		await this.page.mouse.move( x, y, { steps: 8 } );
		this.mouse = { x, y };
		await sleep( ms + 120 );
		return { x, y, box };
	}

	/** Scroll the element into view, glide the cursor to it, park the real mouse there. */
	async moveTo( locator, { dx = 0.5, dy = 0.5 } = {} ) {
		this._raise();
		const el = locator.first();
		await el.waitFor( { state: 'visible' } );
		await el.scrollIntoViewIfNeeded();
		const box = await el.boundingBox();
		if ( ! box ) {
			throw new Error( 'moveTo: element has no box' );
		}
		return this._glide( box, { dx, dy } );
	}

	/** Move to the element, ripple, click. Extra options go to Playwright (e.g. force). */
	async click( locator, { pauseAfter = this.pacing.clickPauseMs, ...clickOptions } = {} ) {
		const { x, y } = await this.moveTo( locator );
		await this._overlay( 'ripple', x, y );
		await locator.first().click( clickOptions );
		await sleep( pauseAfter );
		this._raise();
	}

	/** Click something that loads a new page and wait for that page to load. */
	async clickAndLoad( locator, { pauseAfter = this.pacing.clickPauseMs } = {} ) {
		const { x, y } = await this.moveTo( locator );
		await this._overlay( 'ripple', x, y );
		await sleep( 250 );
		const page = this.page;
		let off = () => {};
		// Listen before clicking, so a fast navigation is not missed.
		const navigated = new Promise( ( resolve, reject ) => {
			const timer = setTimeout( () => {
				off();
				reject( new Error( 'clickAndLoad: no page load within 60 s (for in-app navigation use d.click)' ) );
			}, 60000 );
			const on = ( frame ) => {
				if ( frame === page.mainFrame() ) {
					off();
					resolve();
				}
			};
			off = () => {
				clearTimeout( timer );
				page.off( 'framenavigated', on );
			};
			page.on( 'framenavigated', on );
		} );
		navigated.catch( () => {} );
		try {
			await locator.first().click();
		} catch ( e ) {
			off();
			throw e;
		}
		await navigated;
		await page.waitForLoadState( 'load', { timeout: 60000 } );
		this._raise();
		await this._overlay( 'ready' );
		await this.settle();
		await sleep( pauseAfter );
	}

	/** Click into a field and type with a visible per-character delay. */
	async type( locator, text, { delay = this.pacing.typeDelayMs, clear = false, pauseAfter = 500 } = {} ) {
		await this.click( locator, { pauseAfter: 150 } );
		if ( clear ) {
			await locator.first().fill( '' );
		}
		await locator.first().pressSequentially( text, { delay } );
		await sleep( pauseAfter );
	}

	/** A native select: the cursor goes to it and the option is chosen (native popups are not drawn). */
	async select( locator, option, { pauseAfter = 700 } = {} ) {
		const { x, y } = await this.moveTo( locator );
		await this._overlay( 'ripple', x, y );
		await sleep( 200 );
		await locator.first().selectOption( option );
		await sleep( pauseAfter );
	}

	/**
	 * Choose files for a file input. Relative paths resolve against <release>/scripts/fixtures/.
	 * Files are read here and sent as bytes, so this works with a browser on another machine.
	 */
	async upload( locator, files, { pauseAfter = this.pacing.clickPauseMs } = {} ) {
		this._raise();
		const list = Array.isArray( files ) ? files : [ files ];
		const payloads = await Promise.all(
			list.map( async ( f ) => {
				if ( typeof f !== 'string' ) {
					return f;
				}
				const p = path.isAbsolute( f ) ? f : path.join( this.fixturesDir, f );
				const buffer = await readFile( p ).catch( ( e ) => {
					throw new Error( `upload: cannot read ${ p }: ${ firstLine( e ) }` );
				} );
				return { name: path.basename( p ), mimeType: MIME[ path.extname( p ).toLowerCase() ] || 'application/octet-stream', buffer };
			} )
		);
		const el = locator.first();
		await el.waitFor( { state: 'attached' } );
		// File inputs are often hidden behind a styled label: point at what the user would click.
		let box = null;
		if ( await el.isVisible() ) {
			await el.scrollIntoViewIfNeeded();
			box = await el.boundingBox();
		} else {
			box = await el
				.evaluate( ( input ) => {
					const target = ( input.labels && input.labels[ 0 ] ) || input.closest( 'label' ) || input.parentElement;
					if ( ! target ) {
						return null;
					}
					target.scrollIntoView( { block: 'nearest' } );
					const r = target.getBoundingClientRect();
					return r.width && r.height ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
				} )
				.catch( () => null );
		}
		if ( box ) {
			const { x, y } = await this._glide( box );
			await this._overlay( 'ripple', x, y );
			await sleep( 200 );
		}
		await el.setInputFiles( payloads );
		await sleep( pauseAfter );
		this._raise();
	}

	/** Outline an element for `ms`; `point` moves the cursor to it first. */
	async highlight( locator, ms = 1500, { point = false } = {} ) {
		this._raise();
		const el = locator.first();
		await el.scrollIntoViewIfNeeded();
		if ( point ) {
			await this.moveTo( el, { dx: 0.92, dy: 0.5 } );
		}
		const box = await el.boundingBox();
		if ( box ) {
			await this._overlay( 'highlight', box );
			await sleep( ms );
			await this._overlay( 'highlight', null );
		}
	}

	/**
	 * Switch to another logged-in user inside the same video: clear cookies and storage (keeping
	 * the overlay's state), load that user's saved login, reload `to` (default the current URL).
	 */
	async switchUser( user, { to } = {} ) {
		this._raise();
		if ( ! this.users.includes( user ) ) {
			throw new Error( `switchUser: ${ JSON.stringify( user ) } is not logged in for this story; add it to story.user or story.users` );
		}
		const login = this.logins.get( user );
		const target = to ? this.url( to ) : this.page.url();
		const overlayState = await this.page.evaluate( ( g ) => ( window[ g ] ? window[ g ].getState() : {} ), OVERLAY_NAMES.global ).catch( () => ( {} ) );
		await this.context.clearCookies();
		await this.page
			.evaluate(
				( [ key, s ] ) => {
					try {
						window.localStorage.clear();
					} catch ( e ) {}
					try {
						window.sessionStorage.clear();
						window.sessionStorage.setItem( key, JSON.stringify( s ) );
					} catch ( e ) {}
				},
				[ OVERLAY_NAMES.stateKey, { ...overlayState, user } ]
			)
			.catch( () => {} );
		if ( login.storageState.cookies && login.storageState.cookies.length ) {
			await this.context.addCookies( login.storageState.cookies );
		}
		await this.goto( target, { settle: false } );
		// Local storage can only be written on its own origin, so it goes in after the load.
		const origin = new URL( this.page.url() ).origin;
		const saved = ( login.storageState.origins || [] ).find( ( o ) => o.origin === origin );
		if ( saved && saved.localStorage.length ) {
			await this.page.evaluate( ( items ) => items.forEach( ( { name, value } ) => window.localStorage.setItem( name, value ) ), saved.localStorage );
			await this.goto( target, { settle: false } );
		}
		await this.settle();
	}

	/** Run the adapter's background jobs. Start it without awaiting, await it before the check. */
	runJobs() {
		const p =
			typeof this.config.runJobs === 'function'
				? Promise.resolve()
						.then( () => this.config.runJobs( this.env ) )
						.catch( ( e ) => {
							throw new Error( `adapter.runJobs: ${ errorDetail( e ) }` );
						} )
				: Promise.reject( new Error( 'd.runJobs(): demo.config.mjs has no runJobs hook' ) );
		// Mark handled now; the script's own await still sees the rejection.
		p.catch( () => {} );
		return p;
	}

	/** The contents of a Playwright download (see download.mjs). */
	readDownload( download, opts ) {
		return readDownload( download, opts );
	}

	/**
	 * One expectation: fn(t) throws on failure. A failure is recorded and shown as a red badge,
	 * and the story goes on, so the rest is still recorded and checked.
	 */
	async check( id, fn ) {
		this._raise();
		const exp = this.story.expectations.find( ( e ) => e.id === id );
		if ( ! exp ) {
			throw new Error( `unknown expectation id ${ id } (not in story.expectations)` );
		}
		try {
			await fn( this.t );
			this.results.set( id, { status: 'pass' } );
			console.log( `  check ${ id }: pass` );
			await this._overlay( 'toast', exp.label, true );
		} catch ( e ) {
			this._raise();
			this.results.set( id, { status: 'fail', reason: failureReason( e ) } );
			console.log( `  check ${ id }: FAIL ${ failureReason( e ) }` );
			await this._overlay( 'toast', exp.label, false );
		}
	}

	/** End card with the result of every check (the recorder calls it after run). */
	async endCard( ms = this.pacing.endCardMs ) {
		const exps = this.story.expectations;
		const failed = exps.filter( ( e ) => ! this.results.get( e.id ) || this.results.get( e.id ).status !== 'pass' );
		const head = failed.length
			? `<p class="bad">${ failed.length } of ${ exps.length } checks failed</p><ul>${ failed.map( ( e ) => `<li>${ esc( e.label ) }</li>` ).join( '' ) }</ul>`
			: `<p class="ok">✓ All ${ exps.length } checks passed</p>`;
		await this._overlay( 'caption', '' );
		await this._overlay( 'card', `<span class="id">${ esc( this.story.id ) }</span><h1>${ esc( this.story.title ) }</h1>${ head }` );
		await sleep( ms );
	}
}

/* ----------------------------------------------------------------- recording */

/**
 * Record one story in a new context. Logs in first (unrecorded), then runs the script.
 * Returns { results, error, errorKind, webm, tmpDir, trimAt, titled, viewport }; the caller restores the
 * target, then encodes `webm` and removes `tmpDir`. Login problems throw AdapterError (exit 2).
 */
export async function recordStory( { mod, browser, config, env, release, releaseDir, noVideo } ) {
	const { story } = mod;
	const viewport = viewportOf( story, config );
	const first = story.loggedOut ? null : story.user || config.defaultUser;
	const users = [ ...new Set( [ first, ...( story.users || [] ) ].filter( Boolean ) ) ];
	const logins = new Map();
	for ( const u of users ) {
		console.log( `  login: ${ u }` );
		logins.set( u, await loginUser( browser, config, u, env, viewport ) );
	}

	const tmpDir = noVideo ? null : await mkdtemp( path.join( os.tmpdir(), 'usd-' ) );
	const results = new Map();
	let error = null;
	let errorKind = null;
	let demo = null;
	let ctx = null;
	let video = null;
	let setupError = null;
	try {
		ctx = await browser.newContext( {
			...contextOptions( config, viewport ),
			storageState: first ? logins.get( first ).storageState : undefined,
			...( tmpDir ? { recordVideo: { dir: tmpDir, size: viewport } } : {} ),
		} );
		await ctx.addInitScript( overlayInit, { ...OVERLAY_NAMES, pageCss: config.pageCss || '' } );
		if ( config.initScript ) {
			// The config's own init script: every page and frame, logged in or not.
			await ctx.addInitScript( config.initScript );
		}
		for ( const [ name, l ] of logins ) {
			if ( l.initScript ) {
				await ctx.addInitScript( userInitScript( name, first, l.initScript ) );
			}
		}
		const page = await ctx.newPage();
		page.setDefaultTimeout( 15000 );
		video = page.video();
		demo = new Demo( { page, context: ctx, story, config, env, release, releaseDir, results, viewport, logins, users } );
		setDownloadContext( { config, env } );

		const disarm = armNavigationGuard( page, config.targets, ( message ) => {
			demo._fail( message, 'guard' );
			// Stop driving a page outside the target at once.
			page.close().catch( () => {} );
		} );
		ctx.on( 'page', ( extra ) => {
			if ( extra === page ) {
				return;
			}
			// Record the failure at once (a tab opened by the last step must not be missed), then close it.
			demo._fail( `a new tab opened (${ extra.url() || 'about:blank' }); only the first tab is recorded, so keep the flow in one tab`, 'tab' );
			extra.close().catch( () => {} );
		} );

		try {
			await mod.run( demo );
			demo._raise();
			// Hold the last outcome on screen before the end card covers it.
			await sleep( config.pacing.holdMs );
		} catch ( e ) {
			const pending = demo._pending;
			errorKind = pending && pending.kind === 'guard' ? 'guard' : 'step';
			error = pending ? `Step ${ demo.currentStep ?? '?' } failed: ${ pending.message }` : `Step ${ demo.currentStep ?? '?' } failed: ${ failureReason( e ) }`;
			if ( errorKind === 'guard' ) {
				error = pending.message;
			}
			console.log( `  ${ error }` );
			if ( errorKind === 'step' ) {
				await demo._overlay( 'toast', `Step ${ demo.currentStep ?? '?' } failed`, false );
				await sleep( 1500 );
			}
		}
		disarm();
		if ( errorKind !== 'guard' ) {
			await demo.endCard();
		}
	} catch ( e ) {
		setupError = e;
		throw e;
	} finally {
		setDownloadContext( { config: null, env: null } );
		if ( ctx ) {
			await ctx.close().catch( () => {} );
		}
		if ( setupError ) {
			// The context could not be set up: nothing will encode this recording, so drop its temp dir.
			await cleanupTmp( tmpDir );
		}
	}
	let webm = null;
	if ( video ) {
		webm = await video.path().catch( () => null );
	}
	return { results, error, errorKind, webm, tmpDir, trimAt: Math.max( 0, demo ? demo.trimAt : 0 ), titled: Boolean( demo && demo.titled ), viewport };
}

/** Remove a recording's temp dir (the WebM is never kept). */
export async function cleanupTmp( tmpDir ) {
	if ( tmpDir ) {
		await rm( tmpDir, { recursive: true, force: true } ).catch( () => {} );
	}
}
