/**
 * Review tools: --lint (static checks of stories and scripts), --report (sizes, durations,
 * budgets, index drift) and --contact-sheet (a frame grid of one video).
 *
 * Each takes the context run.mjs builds:
 *   { config, configFile, demosDir, toolkitDir, release: { label, dir, source, exists } | null, args }
 * and returns an exit code (0 clean, 1 findings, 2 cannot run).
 *
 * Nothing here blocks the event loop: child processes go through the async `exec`.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exec } from './adapter-kit.mjs';
import { listStoryScripts, validateStory } from './config.mjs';
import { probeDuration } from './record.mjs';

const MB = 1024 * 1024;
const firstLine = ( e ) => String( ( e && e.message ) || e ).split( '\n' )[ 0 ];
const isObj = ( v ) => v !== null && typeof v === 'object' && ! Array.isArray( v );
const escapeRe = ( s ) => String( s ).replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
const pad = ( n ) => String( n ).padStart( 2, '0' );
const idOf = ( n ) => `US-${ n < 100 ? pad( n ) : n }`;
const keyOf = ( n ) => `us-${ n < 100 ? pad( n ) : n }`;
const slugOk = ( slug ) => /^[a-z0-9]+(?:-[a-z0-9]+){0,4}$/.test( slug );
const rel = ( dir, file ) => path.relative( dir, file ).split( path.sep ).join( '/' );

/** Release folder or an exit-2 message. */
function needRelease( ctx, what ) {
	const r = ctx.release;
	if ( ! r ) {
		console.error( `${ what }: no release folder found in ${ ctx.demosDir }; pass --release <label>` );
		return null;
	}
	if ( ! r.exists ) {
		console.error( `${ what }: release folder ${ r.dir } does not exist` );
		return null;
	}
	return r;
}

async function listDir( dir, filter ) {
	try {
		return ( await readdir( dir ) ).filter( filter ).sort( ( a, b ) => a.localeCompare( b, 'en', { numeric: true } ) );
	} catch ( e ) {
		return [];
	}
}

async function readJson( file ) {
	try {
		return JSON.parse( await readFile( file, 'utf8' ) );
	} catch ( e ) {
		return null;
	}
}

/* ------------------------------------------------------------ source scanning */

/**
 * Two views of a JavaScript source: `text` with comments removed and `code` with comments removed
 * and string and regex bodies blanked (so a word inside a caption never counts as a call).
 * A light scanner, not a parser: enough for the static checks below.
 */
function scanSource( src ) {
	let text = '';
	let code = '';
	const n = src.length;
	let i = 0;
	let lastSig = '';
	const both = ( s ) => {
		text += s;
		code += s;
	};
	const blank = ( s ) => s.replace( /[^\n]/g, ' ' );
	while ( i < n ) {
		const ch = src[ i ];
		const next = src[ i + 1 ];
		if ( ch === '/' && next === '/' ) {
			while ( i < n && src[ i ] !== '\n' ) {
				text += ' ';
				code += ' ';
				i++;
			}
			continue;
		}
		if ( ch === '/' && next === '*' ) {
			const end = src.indexOf( '*/', i + 2 );
			const stop = end === -1 ? n : end + 2;
			both( blank( src.slice( i, stop ) ) );
			i = stop;
			continue;
		}
		if ( ch === '"' || ch === "'" || ch === '`' ) {
			let j = i + 1;
			while ( j < n && src[ j ] !== ch && ( ch === '`' || src[ j ] !== '\n' ) ) {
				j += src[ j ] === '\\' ? 2 : 1;
			}
			const stop = Math.min( j + 1, n );
			const body = src.slice( i, stop );
			text += body;
			code += ch + blank( body.slice( 1, -1 ) ) + ( body.length > 1 ? ch : '' );
			i = stop;
			lastSig = ch;
			continue;
		}
		if ( ch === '/' && ( lastSig === '' || '(,=:[!&|?{};+-*%<>~^'.includes( lastSig ) ) ) {
			// A regular expression literal.
			let j = i + 1;
			let inClass = false;
			while ( j < n && src[ j ] !== '\n' && ( inClass || src[ j ] !== '/' ) ) {
				if ( src[ j ] === '\\' ) {
					j++;
				} else if ( src[ j ] === '[' ) {
					inClass = true;
				} else if ( src[ j ] === ']' ) {
					inClass = false;
				}
				j++;
			}
			const stop = Math.min( j + 1, n );
			text += src.slice( i, stop );
			code += blank( src.slice( i, stop ) );
			i = stop;
			lastSig = '/';
			continue;
		}
		both( ch );
		if ( ! /\s/.test( ch ) ) {
			lastSig = ch;
		}
		i++;
	}
	return { text, code };
}

const SYNC_CALL = /\b(execSync|execFileSync|spawnSync)\s*\(/;
const SYNC_IMPORT = /\bimport\s*(?:\w+\s*,\s*)?\{[^}]*\b(?:execSync|execFileSync|spawnSync)\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/;
const SYNC_REQUIRE = /\b(?:execSync|execFileSync|spawnSync)\b[^;\n]*=\s*require\s*\(\s*['"](?:node:)?child_process['"]\s*\)|\{[^}]*\b(?:execSync|execFileSync|spawnSync)\b[^}]*\}\s*=\s*require\s*\(\s*['"](?:node:)?child_process['"]\s*\)/;

/** Literal ids of d.check( 'E1', ... ) calls, in source order (calls found outside strings and comments). */
function checkIds( { text, code } ) {
	const ids = [];
	const re = /\bd\s*\.\s*check\s*\(\s*(['"`])/g;
	let m;
	while ( ( m = re.exec( code ) ) ) {
		const start = m.index + m[ 0 ].length;
		const end = text.indexOf( m[ 1 ], start );
		const id = end === -1 ? '' : text.slice( start, end );
		if ( id && ! id.includes( '${' ) && ! id.includes( '\\' ) ) {
			ids.push( id );
		}
	}
	return ids;
}

/**
 * Captions of d.step( <n>, '<text>' ) calls, as a Map of step number to caption texts. Calls whose
 * number or caption is not a plain literal (a variable, a template with ${...}) are left out.
 */
function stepCaptions( { text, code } ) {
	const out = new Map();
	const re = /\bd\s*\.\s*step\s*\(\s*(\d+)\s*,\s*(['"`])/g;
	let m;
	while ( ( m = re.exec( code ) ) ) {
		const start = m.index + m[ 0 ].length;
		let j = start;
		while ( j < text.length && text[ j ] !== m[ 2 ] ) {
			j += text[ j ] === '\\' ? 2 : 1;
		}
		if ( j >= text.length ) {
			continue;
		}
		const raw = text.slice( start, j );
		if ( raw.includes( '${' ) ) {
			continue;
		}
		const n = Number( m[ 1 ] );
		out.set( n, [ ...( out.get( n ) || [] ), raw.replace( /\\(.)/g, '$1' ) ] );
	}
	return out;
}

/** The quoted names ("..." or curly quotes) in a numbered story step line, keyed by its number. */
function stepQuotes( stepLine ) {
	const m = /^(\d+)\.\s+(.*)$/.exec( stepLine );
	if ( ! m ) {
		return null;
	}
	const quotes = [ ...m[ 2 ].matchAll( /"([^"]+)"|\u201c([^\u201d]+)\u201d/g ) ].map( ( q ) => ( q[ 1 ] || q[ 2 ] ).trim() ).filter( Boolean );
	return { n: Number( m[ 1 ] ), quotes };
}

/* ---------------------------------------------------------------- story files */

/**
 * Parse one area file into stories: { id, num, title, line, profile, variant, allVariants,
 * loggedOut, viewport, video, script, steps, expected }. A story starts at a `## US-NN` heading
 * and runs to the next `## `.
 */
function parseStoryFile( text, config ) {
	const lines = text.split( /\r?\n/ );
	const stories = [];
	let cur = null;
	let section = 'meta';
	let fence = false;
	const variantRe = new RegExp( `(?:variant|${ escapeRe( config.variantLabel || 'Variant' ) })\\s*[:=]?\\s*\`([^\`]+)\``, 'i' );
	// The metadata line's variant part says "All …" for a story that applies to every variant.
	const allRe = new RegExp( `\\*\\*${ escapeRe( config.variantLabel || 'Variant' ) }:?\\*\\*:?\\s*All\\b`, 'i' );
	lines.forEach( ( raw, idx ) => {
		const line = raw.replace( /\s+$/, '' );
		if ( /^\s*(```|~~~)/.test( line ) ) {
			fence = ! fence;
			return;
		}
		if ( fence ) {
			return;
		}
		const head = /^##\s+(US-\d+)\s*(?:[—–-]+\s*(.*))?$/i.exec( line );
		if ( head ) {
			cur = { id: head[ 1 ].toUpperCase(), num: Number( head[ 1 ].slice( 3 ) ), title: ( head[ 2 ] || '' ).trim(), line: idx + 1, steps: [], expected: [], profile: null, variant: null, video: null, script: null, startingState: false, allVariants: false, loggedOut: false, viewport: null };
			stories.push( cur );
			section = 'meta';
			return;
		}
		if ( /^#{1,2}\s/.test( line ) ) {
			cur = null;
			return;
		}
		if ( ! cur ) {
			return;
		}
		if ( /^\*\*Steps\b/i.test( line ) ) {
			section = 'steps';
			return;
		}
		if ( /^\*\*Expected\b/i.test( line ) ) {
			section = 'expected';
			return;
		}
		if ( section === 'meta' ) {
			if ( /\*\*Starting state:?\*\*/i.test( line ) ) {
				cur.startingState = true;
				const ticks = [ ...line.matchAll( /`([^`]+)`/g ) ].map( ( m ) => m[ 1 ] );
				cur.profile = ticks[ 0 ] || null;
				const v = variantRe.exec( line );
				cur.variant = v ? v[ 1 ] : ticks[ 1 ] || null;
				// Optional trailing parts: "· logged out", "· viewport 390×844" (also "phone viewport 390x844"
				// or "390×844 viewport").
				cur.loggedOut = /·\s*logged out\b/i.test( line );
				const vp = /\bviewport\b[^·\d]*?(\d+)\s*[×x]\s*(\d+)|(\d+)\s*[×x]\s*(\d+)\s*(?:px\s*)?viewport\b/i.exec( line );
				cur.viewport = vp ? { width: Number( vp[ 1 ] || vp[ 3 ] ), height: Number( vp[ 2 ] || vp[ 4 ] ) } : null;
			}
			if ( allRe.test( line ) ) {
				cur.allVariants = true;
			}
			const v = /\*\*Video:?\*\*:?\s*`([^`]+)`/i.exec( line );
			if ( v ) {
				cur.video = v[ 1 ].trim();
			}
			const s = /\*\*Script:?\*\*:?\s*`([^`]+)`/i.exec( line );
			if ( s ) {
				cur.script = s[ 1 ].trim();
			}
		} else if ( section === 'steps' ) {
			if ( /^\s*\d+\.\s+\S/.test( line ) ) {
				cur.steps.push( line.trim() );
			} else if ( /^\*\*/.test( line ) ) {
				section = 'other';
			}
		} else if ( section === 'expected' ) {
			const b = /^\s*[-*+]\s+(.+)$/.exec( line );
			if ( b ) {
				cur.expected.push( b[ 1 ].trim() );
			} else if ( /^\s+\S/.test( line ) && cur.expected.length ) {
				cur.expected[ cur.expected.length - 1 ] += ` ${ line.trim() }`;
			} else if ( /^\*\*/.test( line ) ) {
				section = 'other';
			}
		}
	} );
	return stories;
}

/** Story-file problems that need no script. */
function storyProblems( s, config, releaseDir ) {
	const out = [];
	const where = s.id;
	if ( ! s.title ) {
		out.push( `${ where }: heading has no title (use "## ${ s.id } — Title")` );
	}
	if ( s.steps.length < 3 || s.steps.length > 10 ) {
		out.push( `${ where }: ${ s.steps.length } numbered step(s) under **Steps**; a story has 3 to 10` );
	}
	if ( s.expected.length < 1 ) {
		out.push( `${ where }: no Expected line (bullets under **Expected (checked by the script)**)` );
	}
	if ( ! s.startingState ) {
		out.push( `${ where }: no "Starting state" bullet naming the profile in backticks` );
	} else if ( ! s.profile ) {
		out.push( `${ where }: "Starting state" names no profile in backticks` );
	} else if ( ! Object.hasOwn( config.profiles, s.profile ) ) {
		out.push( `${ where }: profile \`${ s.profile }\` is not in config.profiles (${ Object.keys( config.profiles ).join( ', ' ) })` );
	}
	if ( config.variants ) {
		if ( ! s.variant ) {
			out.push( `${ where }: no variant declared in "Starting state" (write ${ ( config.variantLabel || 'variant' ).toLowerCase() } \`<key>\`; one of ${ Object.keys( config.variants ).join( ', ' ) })` );
		} else if ( ! Object.hasOwn( config.variants, s.variant ) ) {
			out.push( `${ where }: variant \`${ s.variant }\` is not in config.variants (${ Object.keys( config.variants ).join( ', ' ) })` );
		}
	}
	const named = ( label, value, ext, dir ) => {
		if ( ! value ) {
			out.push( `${ where }: no ${ label } path declared (**${ label }:** \`${ dir }/${ keyOf( s.num ) }-<slug>.${ ext }\`)` );
			return null;
		}
		const base = path.posix.basename( value );
		const m = new RegExp( `^(us-\\d{2,3})-(.+)\\.${ ext }$` ).exec( base );
		if ( ! m ) {
			out.push( `${ where }: ${ label } "${ value }" is not named us-NN-<slug>.${ ext }` );
			return null;
		}
		if ( m[ 1 ] !== keyOf( s.num ) ) {
			out.push( `${ where }: ${ label } "${ base }" does not start with ${ keyOf( s.num ) }` );
		}
		if ( ! slugOk( m[ 2 ] ) ) {
			out.push( `${ where }: ${ label } slug "${ m[ 2 ] }" is not valid (at most 5 words, lowercase letters and digits, hyphens)` );
		}
		return base.slice( 0, -( ext.length + 1 ) );
	};
	const vBase = named( 'Video', s.video, 'mp4', 'videos' );
	const sBase = named( 'Script', s.script, 'mjs', 'scripts' );
	if ( vBase && sBase && vBase !== sBase ) {
		out.push( `${ where }: Video "${ vBase }.mp4" and Script "${ sBase }.mjs" use different slugs` );
	}
	if ( sBase && ! existsSync( path.join( releaseDir, s.script ) ) ) {
		out.push( `${ where }: script file ${ s.script } does not exist` );
	}
	return out;
}

/* --------------------------------------------------------------------- lint */

export async function lint( ctx ) {
	const release = needRelease( ctx, '--lint' );
	if ( ! release ) {
		return 2;
	}
	const { config } = ctx;
	const dir = release.dir;
	const found = []; // { file, message }
	const add = ( file, message ) => found.push( { file, message } );
	const warnings = []; // { file, message }: printed, never change the exit code

	// Story files, in file order; IDs run on from one file to the next.
	const storyDir = path.join( dir, 'stories' );
	const storyFiles = await listDir( storyDir, ( f ) => f.endsWith( '.md' ) );
	const stories = [];
	for ( const name of storyFiles ) {
		const file = `stories/${ name }`;
		let text;
		try {
			text = await readFile( path.join( storyDir, name ), 'utf8' );
		} catch ( e ) {
			add( file, `cannot read: ${ firstLine( e ) }` );
			continue;
		}
		for ( const s of parseStoryFile( text, config ) ) {
			stories.push( { ...s, file } );
		}
	}
	if ( ! stories.length ) {
		add( 'stories/', 'no stories found (expected "## US-NN — Title" headings in stories/*.md)' );
	}
	const seen = new Map();
	let lastNum = 0;
	stories.forEach( ( s ) => {
		const form = s.id === idOf( s.num );
		if ( ! form ) {
			add( s.file, `${ s.id }: ID must be written ${ idOf( s.num ) } (two digits, three above 99)` );
		}
		if ( seen.has( s.id ) ) {
			add( s.file, `${ s.id }: ID is used twice (first in ${ seen.get( s.id ) })` );
		} else {
			seen.set( s.id, s.file );
			if ( s.num <= lastNum ) {
				add( s.file, `${ s.id }: out of order (IDs must ascend; gaps are allowed, the previous ID is ${ idOf( lastNum ) })` );
			}
			lastNum = Math.max( lastNum, s.num );
		}
		for ( const m of storyProblems( s, config, dir ) ) {
			add( s.file, m );
		}
	} );

	// Scripts.
	const scriptNames = await listDir( path.join( dir, 'scripts' ), ( f ) => /^us-/i.test( f ) && /\.m?js$/.test( f ) );
	const listed = listStoryScripts( dir );
	const byNum = new Map();
	for ( const s of listed ) {
		if ( byNum.has( s.num ) ) {
			add( `scripts/${ path.basename( s.file ) }`, `story number ${ s.num } is also used by scripts/${ path.basename( byNum.get( s.num ).file ) }` );
		} else {
			byNum.set( s.num, s );
		}
	}
	for ( const name of scriptNames ) {
		if ( ! listed.some( ( s ) => path.basename( s.file ) === name ) ) {
			add( `scripts/${ name }`, 'file name must be us-NN-<slug>.mjs (two or three digits, lowercase slug with hyphens)' );
		}
	}
	for ( const s of stories ) {
		if ( ! byNum.has( s.num ) && ! ( s.script && existsSync( path.join( dir, s.script ) ) ) ) {
			add( s.file, `${ s.id }: no script scripts/${ keyOf( s.num ) }-*.mjs` );
		}
	}

	for ( const script of listed ) {
		const name = path.basename( script.file );
		const file = `scripts/${ name }`;
		const base = name.slice( 0, -4 );
		let src = '';
		try {
			src = await readFile( script.file, 'utf8' );
		} catch ( e ) {
			add( file, `cannot read: ${ firstLine( e ) }` );
			continue;
		}
		const { text, code } = scanSource( src );

		if ( SYNC_CALL.test( code ) || SYNC_IMPORT.test( text ) || SYNC_REQUIRE.test( text ) ) {
			add( file, 'uses a synchronous child-process call (execSync, execFileSync or spawnSync); it freezes the recording, use d.runJobs() or exec() from adapter-kit.mjs' );
		}

		let mod = null;
		try {
			mod = await import( `${ pathToFileURL( script.file ).href }?lint=${ Date.now() }` );
		} catch ( e ) {
			add( file, `cannot import the script to read \`story\`: ${ firstLine( e ) }` );
		}
		const ids = checkIds( { text, code } );
		if ( ! mod ) {
			continue;
		}
		if ( typeof mod.run !== 'function' ) {
			add( file, 'must export `run(d)` (an async function)' );
		}
		const story = mod.story;
		if ( ! isObj( story ) ) {
			add( file, 'must export `story`' );
			continue;
		}
		// Metadata against the config (profile, variant, users, required fields).
		for ( const m of validateStory( story, config, name ) ) {
			add( file, m.startsWith( `${ name }: ` ) ? m.slice( name.length + 2 ) : m );
		}
		if ( typeof story.id === 'string' && story.id.toUpperCase() !== idOf( script.num ) ) {
			add( file, `story.id ${ story.id } does not match the file name (expected ${ idOf( script.num ) })` );
		}
		if ( typeof story.video === 'string' && story.video !== `${ base }.mp4` ) {
			add( file, `story.video "${ story.video }" should be "${ base }.mp4" (same name as the script)` );
		}

		// Expectations: unique ids, exactly one d.check each, no undeclared check ids.
		const expectations = Array.isArray( story.expectations ) ? story.expectations : [];
		const declared = [];
		for ( const e of expectations ) {
			if ( ! isObj( e ) || typeof e.id !== 'string' || typeof e.text !== 'string' ) {
				add( file, 'every story.expectations entry needs a string `id` and `text`' );
				continue;
			}
			if ( declared.includes( e.id ) ) {
				add( file, `expectation id ${ e.id } is declared twice` );
			}
			declared.push( e.id );
		}
		for ( const id of declared ) {
			const n = ids.filter( ( x ) => x === id ).length;
			if ( n === 0 ) {
				add( file, `expectation ${ id } has no d.check( '${ id }', ... ) call` );
			} else if ( n > 1 ) {
				add( file, `expectation ${ id } has ${ n } d.check calls (exactly one is allowed)` );
			}
		}
		for ( const id of new Set( ids ) ) {
			if ( ! declared.includes( id ) ) {
				add( file, `d.check( '${ id }', ... ) is not declared in story.expectations` );
			}
		}

		// Against the story file: same Expected lines, same order, same text.
		const entry = stories.find( ( s ) => s.num === script.num );
		if ( ! entry ) {
			add( file, `no story ${ idOf( script.num ) } in stories/*.md` );
			continue;
		}
		const lines = entry.expected;
		if ( lines.length !== expectations.length ) {
			add( file, `story.expectations has ${ expectations.length } entries but ${ entry.file } has ${ lines.length } Expected line(s) for ${ entry.id }` );
		}
		for ( let i = 0; i < Math.min( lines.length, expectations.length ); i++ ) {
			const a = String( expectations[ i ].text ?? '' ).trim();
			const b = lines[ i ];
			if ( a === b ) {
				continue;
			}
			let k = 0;
			while ( k < a.length && k < b.length && a[ k ] === b[ k ] ) {
				k++;
			}
			const clip = ( s ) => JSON.stringify( s.slice( Math.max( 0, k - 12 ), k + 28 ) );
			add( file, `expectation ${ expectations[ i ].id } (Expected line ${ i + 1 }) is not verbatim from ${ entry.file}: first difference at character ${ k + 1 }, script ${ clip( a ) }, story file ${ clip( b ) }` );
		}
		// Captions follow the story steps: each quoted name in step n appears in its d.step( n, ... ) caption.
		const captions = stepCaptions( { text, code } );
		const fold = ( v ) => v.replace( /\s+/g, ' ' ).toLowerCase();
		for ( const line of entry.steps ) {
			const step = stepQuotes( line );
			const texts = step ? captions.get( step.n ) : null;
			if ( ! texts ) {
				continue;
			}
			for ( const q of step.quotes ) {
				if ( ! texts.some( ( c ) => fold( c ).includes( fold( q ) ) ) ) {
					warnings.push( { file, message: `the d.step( ${ step.n }, ... ) caption leaves out "${ q }" from step ${ step.n } of ${ entry.id } in ${ entry.file }` } );
				}
			}
		}
		if ( entry.profile && story.profile && entry.profile !== story.profile ) {
			add( file, `story.profile "${ story.profile }" differs from the story file's profile "${ entry.profile }"` );
		}
		if ( config.variants && entry.variant && story.variant && entry.variant !== story.variant ) {
			add( file, `story.variant "${ story.variant }" differs from the story file's variant "${ entry.variant }"` );
		}
		// The story file's labels against the script's flags (warnings).
		if ( config.variants && entry.allVariants !== Boolean( story.appliesToAll ) ) {
			warnings.push( { file, message: entry.allVariants ? `${ entry.file } labels ${ entry.id } "All …" but the script does not set story.appliesToAll: true` : `story.appliesToAll is set but ${ entry.file } does not label ${ entry.id } "All …" in its ${ config.variantLabel } line` } );
		}
		if ( entry.startingState && entry.loggedOut !== Boolean( story.loggedOut ) ) {
			warnings.push( { file, message: entry.loggedOut ? `${ entry.file } says ${ entry.id } starts logged out but the script does not set story.loggedOut: true` : `story.loggedOut is set but the Starting state of ${ entry.id } in ${ entry.file } does not say "· logged out"` } );
		}
		const vpOf = ( v ) => ( v ? `${ v.width }×${ v.height }` : null );
		if ( entry.startingState && vpOf( entry.viewport ) !== vpOf( isObj( story.viewport ) ? story.viewport : null ) ) {
			warnings.push( { file, message: `the Starting state of ${ entry.id } in ${ entry.file } says ${ entry.viewport ? `viewport ${ vpOf( entry.viewport ) }` : 'no viewport' }, the script ${ isObj( story.viewport ) ? `sets story.viewport ${ vpOf( story.viewport ) }` : 'sets no story.viewport' }` } );
		}
	}

	for ( const f of found ) {
		console.log( `${ f.file }: ${ f.message }` );
	}
	for ( const w of warnings ) {
		console.log( `WARNING: ${ w.file }: ${ w.message }` );
	}
	const files = new Set( found.map( ( f ) => f.file ) ).size;
	const scope = `${ stories.length } stories in ${ storyFiles.length } file(s), ${ listed.length } script(s)${ warnings.length ? `, ${ warnings.length } warning(s)` : '' }`;
	if ( found.length ) {
		console.log( `Lint: ${ found.length } problem(s) in ${ files } file(s) (${ scope })` );
		return 1;
	}
	console.log( `Lint: clean (${ scope })` );
	return 0;
}

/* ------------------------------------------------------------------- report */

/** Rows of the release index table: [{ key, id, title, video, result, recorded }]; null without a table. */
function parseIndex( text ) {
	const lines = text.split( /\r?\n/ );
	const cells = ( l ) => l.trim().replace( /^\|/, '' ).replace( /\|$/, '' ).split( '|' ).map( ( c ) => c.trim() );
	const at = lines.findIndex( ( l ) => {
		if ( ! l.trim().startsWith( '|' ) ) {
			return false;
		}
		const c = cells( l ).map( ( x ) => x.toLowerCase() );
		return c.includes( 'id' ) && c.includes( 'result' );
	} );
	if ( at === -1 ) {
		return null;
	}
	const head = cells( lines[ at ] ).map( ( x ) => x.toLowerCase() );
	const col = ( n ) => head.indexOf( n );
	const rows = [];
	for ( let i = at + 1; i < lines.length && lines[ i ].trim().startsWith( '|' ); i++ ) {
		if ( /^\|?[\s:|-]+\|?$/.test( lines[ i ].trim() ) ) {
			continue;
		}
		const c = cells( lines[ i ] );
		const m = /US-(\d{2,3})/i.exec( c[ col( 'id' ) ] || '' );
		if ( ! m ) {
			continue;
		}
		const video = /([\w./-]+\.mp4)/.exec( c[ col( 'video' ) ] || '' );
		rows.push( {
			key: `us-${ m[ 1 ] }`,
			id: `US-${ m[ 1 ] }`,
			title: c[ col( 'title' ) ] || '',
			video: video ? video[ 1 ] : '',
			result: ( c[ col( 'result' ) ] || '' ).replace( /[*_`]/g, '' ).trim().toLowerCase(),
			recorded: ( c[ col( 'recorded' ) ] || '' ).replace( /[*_`]/g, '' ).trim(),
		} );
	}
	return rows;
}

const localDate = ( d ) => `${ d.getFullYear() }-${ pad( d.getMonth() + 1 ) }-${ pad( d.getDate() ) }`;

/** The text of a `## <title>` section of a Markdown file, up to the next `## ` heading ('' when missing). */
function section( text, title ) {
	const lines = text.split( /\r?\n/ );
	const at = lines.findIndex( ( l ) => new RegExp( `^##\\s+${ escapeRe( title ) }\\s*$`, 'i' ).test( l.trim() ) );
	if ( at === -1 ) {
		return null;
	}
	const end = lines.findIndex( ( l, i ) => i > at && /^##\s/.test( l ) );
	return lines.slice( at + 1, end === -1 ? undefined : end ).join( '\n' );
}

/**
 * The index's Recording environment, built from the latest non-scratch records: each distinct
 * command, versions line and encode line, with the stories it covers. Lines ready to paste.
 */
function environmentBlock( records ) {
	const group = ( value ) => {
		const out = new Map();
		for ( const [ key, rec ] of [ ...records ].sort( ( a, b ) => a[ 0 ].localeCompare( b[ 0 ], 'en', { numeric: true } ) ) ) {
			const v = value( rec );
			if ( v ) {
				const g = out.get( v ) || { ids: [], dates: [] };
				g.ids.push( key.toUpperCase() );
				if ( rec.finishedAt ) {
					g.dates.push( String( rec.finishedAt ).slice( 0, 10 ) );
				}
				out.set( v, g );
			}
		}
		return [ ...out ];
	};
	const versionLine = ( v ) => ( isObj( v ) ? Object.entries( v ).map( ( [ k, val ] ) => `${ k } ${ val }` ).join( ' · ' ) : '' );
	const commands = group( ( r ) => r.command );
	const versions = group( ( r ) => versionLine( r.versions ) );
	const encodes = group( ( r ) => r.encode );
	if ( ! commands.length && ! versions.length && ! encodes.length ) {
		return null;
	}
	const span = ( dates ) => {
		const d = [ ...new Set( dates ) ].sort();
		return d.length ? ( d.length > 1 ? `${ d[ 0 ] } to ${ d[ d.length - 1 ] }` : d[ 0 ] ) : 'date unknown';
	};
	const list = ( title, items, fmt ) => [ `- ${ title }:`, ...items.map( ( [ v, g ] ) => `  - ${ fmt( v, g ) } (${ g.ids.join( ', ' ) })` ) ];
	return [
		...list( 'Command(s)', commands, ( v ) => `\`${ v }\`` ),
		...list( 'Versions', versions, ( v, g ) => `${ v } on ${ span( g.dates ) }` ),
		...list( 'Resolution and encoding', encodes, ( v ) => v ),
	];
}

export async function report( ctx ) {
	const release = needRelease( ctx, '--report' );
	if ( ! release ) {
		return 2;
	}
	const { config } = ctx;
	const dir = release.dir;
	const videoDir = path.resolve( dir, config.output.videoDir );
	const keyFrom = ( name ) => {
		const m = /^us-(\d{2,3})(?:-|\.|$)/i.exec( name );
		return m ? `us-${ m[ 1 ] }` : null;
	};

	// Facts on disk: videos, latest non-scratch records, story titles, scripts.
	const videos = new Map(); // key -> { file, name, bytes }
	for ( const name of await listDir( videoDir, ( f ) => f.endsWith( '.mp4' ) ) ) {
		const key = keyFrom( name );
		if ( key ) {
			const file = path.join( videoDir, name );
			videos.set( key, { file, name, bytes: ( await stat( file ) ).size } );
		}
	}
	const records = new Map();
	for ( const name of await listDir( path.join( dir, '.last-run' ), ( f ) => /^us-.*\.json$/.test( f ) ) ) {
		const rec = await readJson( path.join( dir, '.last-run', name ) );
		if ( rec && rec.scratch !== true ) {
			records.set( keyFrom( name ), rec );
		}
	}
	const titles = new Map();
	for ( const name of await listDir( path.join( dir, 'stories' ), ( f ) => f.endsWith( '.md' ) ) ) {
		const text = await readFile( path.join( dir, 'stories', name ), 'utf8' ).catch( () => '' );
		for ( const s of parseStoryFile( text, config ) ) {
			titles.set( `us-${ String( s.num ).padStart( 2, '0' ) }`, s.title );
		}
	}
	const scripts = new Set( listStoryScripts( dir ).map( ( s ) => s.key ) );

	let index = null;
	let readme = '';
	try {
		readme = await readFile( path.join( dir, 'README.md' ), 'utf8' );
		index = parseIndex( readme );
	} catch ( e ) {
		index = undefined; // no file
	}
	const rows = new Map( ( index || [] ).map( ( r ) => [ r.key, r ] ) );

	const keys = [ ...new Set( [ ...scripts, ...videos.keys(), ...records.keys(), ...rows.keys() ] ) ]
		.sort( ( a, b ) => a.localeCompare( b, 'en', { numeric: true } ) );

	const resolveVideo = ( key ) => {
		const rec = records.get( key );
		if ( rec && rec.mp4 ) {
			const f = path.isAbsolute( rec.mp4 ) ? rec.mp4 : path.join( dir, rec.mp4 );
			if ( existsSync( f ) ) {
				return { file: f, bytes: null };
			}
		}
		return videos.get( key ) || null;
	};

	console.log( `Report for release ${ release.label } (${ dir })` );
	const warnings = [];
	const drift = [];
	let totalBytes = 0;
	for ( const v of videos.values() ) {
		totalBytes += v.bytes;
	}

	console.log( `\n${ 'ID'.padEnd( 7 ) }${ 'Size'.padStart( 9 ) }${ 'Duration'.padStart( 10 ) }  ${ 'Latest record'.padEnd( 28 ) }Video` );
	for ( const key of keys ) {
		const id = key.toUpperCase();
		const vid = resolveVideo( key );
		let size = '-';
		let dur = '-';
		if ( vid ) {
			const bytes = vid.bytes ?? ( await stat( vid.file ) ).size;
			size = `${ ( bytes / MB ).toFixed( 2 ) } MB`;
			const d = await probeDuration( vid.file );
			dur = d === null ? '?' : `${ d } s`;
			if ( bytes > config.budgets.storyMB * MB ) {
				warnings.push( `${ id } video is ${ ( bytes / MB ).toFixed( 2 ) } MB, over the story budget of ${ config.budgets.storyMB } MB` );
			}
		}
		const rec = records.get( key );
		const recText = rec ? `${ rec.status }${ rec.finishedAt ? ` ${ String( rec.finishedAt ).slice( 0, 10 ) }` : '' }` : 'no record';
		const title = titles.get( key ) || ( rec && rec.title ) || '';
		console.log( `${ id.padEnd( 7 ) }${ size.padStart( 9 ) }${ dur.padStart( 10 ) }  ${ recText.padEnd( 28 ) }${ vid ? rel( dir, vid.file ) : '-' }${ title ? `  (${ title })` : '' }` );
	}
	console.log( `\nVideos: ${ videos.size } in ${ rel( process.cwd(), videoDir ) || '.' }, ${ ( totalBytes / MB ).toFixed( 2 ) } MB total` );
	if ( totalBytes > config.budgets.releaseMB * MB ) {
		warnings.push( `release videos total ${ ( totalBytes / MB ).toFixed( 1 ) } MB, over the release budget of ${ config.budgets.releaseMB } MB` );
	}

	const env = environmentBlock( records );
	if ( env ) {
		console.log( '\nRecording environment, from the latest non-scratch records (paste it into the index):' );
		console.log( env.join( '\n' ) );
	}

	// Index drift.
	const notes = [];
	if ( index === undefined ) {
		drift.push( 'no index: README.md is missing in the release folder' );
	} else if ( index === null ) {
		drift.push( 'README.md has no stories table (a header row with ID and Result columns)' );
	} else {
		const dates = ( rec ) => {
			if ( ! rec || ! rec.finishedAt ) {
				return [];
			}
			const d = new Date( rec.finishedAt );
			return Number.isNaN( d.getTime() ) ? [] : [ d.toISOString().slice( 0, 10 ), localDate( d ) ];
		};
		for ( const row of index ) {
			const rec = records.get( row.key );
			const vid = resolveVideo( row.key );
			const recorded = row.result === 'pass' || row.result === 'fail';
			if ( ! [ 'pass', 'fail', 'not recorded' ].includes( row.result ) ) {
				drift.push( `${ row.id }: Result "${ row.result }" must be pass, fail or not recorded` );
			}
			if ( rec ) {
				if ( rec.status === 'pass' || rec.status === 'fail' ) {
					if ( row.result !== rec.status ) {
						drift.push( `${ row.id }: index says ${ row.result || '(empty)' }, latest record says ${ rec.status }` );
					}
					const ok = dates( rec );
					if ( recorded && ok.length && /^\d{4}-\d{2}-\d{2}$/.test( row.recorded ) && ! ok.includes( row.recorded ) ) {
						drift.push( `${ row.id }: index says recorded ${ row.recorded }, latest record finished ${ ok[ 0 ] }` );
					}
				} else if ( recorded ) {
					drift.push( `${ row.id }: index says ${ row.result }, but the latest record is ${ rec.status } (exit ${ rec.exitCode })` );
				}
				if ( row.video && rec.mp4 && path.posix.normalize( row.video ) !== path.posix.normalize( rec.mp4.split( path.sep ).join( '/' ) ) ) {
					drift.push( `${ row.id }: index lists ${ row.video }, the latest record wrote ${ rec.mp4 }` );
				}
			}
			if ( recorded || ( row.video && vid ) ) {
				const listed = row.video && existsSync( path.join( dir, row.video ) );
				if ( ! listed ) {
					drift.push( `${ row.id }: row without a video${ row.video ? ` (${ row.video } not found)` : ' (no video path in the row)' }` );
				}
			}
		}
		for ( const [ key, v ] of videos ) {
			if ( ! rows.has( key ) ) {
				drift.push( `${ key.toUpperCase() }: video ${ rel( dir, v.file ) } has no row in the index` );
			}
		}
		for ( const [ key, rec ] of records ) {
			if ( ! rows.has( key ) && ! videos.has( key ) ) {
				drift.push( `${ key.toUpperCase() }: has a ${ rec.status } record but no row in the index` );
			}
		}
		// Recording environment: every command of the latest records appears in that section.
		const envText = section( readme, 'Recording environment' );
		const commands = [ ...new Set( [ ...records.values() ].map( ( r ) => r.command ).filter( Boolean ) ) ];
		if ( commands.length && envText === null ) {
			drift.push( 'README.md has no "## Recording environment" section; paste the block above' );
		} else {
			for ( const c of commands ) {
				if ( ! envText.includes( c ) ) {
					drift.push( `Recording environment does not list the command \`${ c }\` of the latest records; paste the block above` );
				}
			}
		}
		// Rows that claim a result this machine cannot check.
		const unchecked = index.filter( ( row ) => ( row.result === 'pass' || row.result === 'fail' ) && ! records.has( row.key ) );
		if ( unchecked.length ) {
			notes.push( `${ unchecked.length } index row(s) have no run record on this machine (${ unchecked.map( ( r ) => r.id ).join( ', ' ) }); their Result and Recorded were not checked` );
		}
	}

	console.log( '' );
	for ( const w of warnings ) {
		console.log( `WARNING: ${ w }` );
	}
	for ( const d of drift ) {
		console.log( `DRIFT: ${ d }` );
	}
	for ( const n of notes ) {
		console.log( `NOTE: ${ n }` );
	}
	console.log( `Report: ${ keys.length } stories, ${ videos.size } videos, ${ warnings.length } budget warning(s), ${ drift.length } index drift item(s)` );
	return drift.length ? 1 : 0;
}

/* ------------------------------------------------------------ contact sheet */

export async function contactSheet( ctx, storyId ) {
	const release = needRelease( ctx, '--contact-sheet' );
	if ( ! release ) {
		return 2;
	}
	const m = /^(?:us-?)?(\d{1,3})$/i.exec( String( storyId || '' ).trim() );
	if ( ! m ) {
		console.error( `--contact-sheet: ${ JSON.stringify( storyId ) } is not a story (use us-03, US-03, 03 or 3)` );
		return 2;
	}
	const num = Number( m[ 1 ] );
	const key = keyOf( num );
	const { config } = ctx;

	const candidates = [];
	for ( const sub of [ '', 'scratch' ] ) {
		const rec = await readJson( path.join( release.dir, '.last-run', sub, `${ key }.json` ) );
		if ( rec && rec.mp4 ) {
			candidates.push( path.isAbsolute( rec.mp4 ) ? rec.mp4 : path.join( release.dir, rec.mp4 ) );
		}
	}
	const dirs = [ path.resolve( release.dir, config.output.videoDir ) ];
	if ( process.env.VIDEO_DIR ) {
		dirs.push( path.resolve( process.env.VIDEO_DIR ) );
	}
	for ( const d of dirs ) {
		for ( const name of await listDir( d, ( f ) => f.startsWith( `${ key }-` ) && f.endsWith( '.mp4' ) ) ) {
			candidates.push( path.join( d, name ) );
		}
	}
	const mp4 = candidates.find( ( f ) => existsSync( f ) );
	if ( ! mp4 ) {
		console.error( `--contact-sheet: no video for ${ key.toUpperCase() } (looked at its run records and ${ dirs.map( ( d ) => rel( process.cwd(), d ) || '.' ).join( ', ' ) })` );
		return 2;
	}

	// One frame per 5 s, nine frames; a longer video widens the interval so the grid still covers all of it.
	const dur = await probeDuration( mp4 );
	const every = dur && dur > 45 ? Math.ceil( dur / 9 ) : 5;
	let outDir;
	try {
		if ( process.env.VIDEO_DIR ) {
			outDir = path.resolve( process.env.VIDEO_DIR );
			await mkdir( outDir, { recursive: true } );
		} else {
			outDir = await mkdtemp( path.join( os.tmpdir(), 'usd-' ) );
		}
	} catch ( e ) {
		console.error( `--contact-sheet: cannot create the output folder: ${ firstLine( e ) }` );
		return 2;
	}
	const out = path.join( outDir, `usd-contact-${ key }.png` );
	try {
		await exec( 'ffmpeg', [ '-y', '-v', 'error', '-i', mp4, '-vf', `fps=1/${ every },scale=640:-1,tile=3x3`, '-frames:v', '1', out ], { cwd: process.cwd() } );
	} catch ( e ) {
		const missing = /ENOENT/.test( String( ( e && e.message ) || e ) );
		console.error( `--contact-sheet: ${ missing ? 'ffmpeg not found on PATH' : `ffmpeg failed: ${ firstLine( ( e && e.stderr ) || e ) }` }` );
		return 2;
	}
	if ( ! existsSync( out ) ) {
		console.error( '--contact-sheet: ffmpeg wrote no image' );
		return 2;
	}
	console.log( `Contact sheet for ${ key.toUpperCase() }: ${ rel( process.cwd(), mp4 ) || mp4 } (${ dur ?? '?' } s, one frame every ${ every } s, 3x3)` );
	console.log( out );
	return 0;
}
