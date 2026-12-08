/**
 * Read a Playwright download from a story script.
 *
 * With a local browser the file sits on this machine and is read directly. With a browser on
 * another machine or in a container, `download.path()` names a file over there and the bytes come
 * from `config.readRemoteFile(remotePath, env)`, which the adapter supplies (for example a copy
 * out of the browser's container). Read the download before the story ends: the recording
 * context deletes it on close.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

// Set by the recorder for the story in progress.
const current = { config: null, env: null };

export function setDownloadContext( { config, env } ) {
	current.config = config;
	current.env = env;
}

/**
 * The download's contents: text (utf8) by default, a Buffer with { encoding: null }.
 *
 * @param {object} download The `download` event's object.
 * @param {{ encoding?: string|null }} [opts]
 */
export async function readDownload( download, { encoding = 'utf8' } = {} ) {
	const failure = await download.failure();
	if ( failure ) {
		throw new Error( `download failed: ${ failure }` );
	}
	const where = await download.path().catch( () => null );
	let bytes;
	if ( where && existsSync( where ) ) {
		bytes = await readFile( where );
	} else if ( current.config && typeof current.config.readRemoteFile === 'function' ) {
		if ( ! where ) {
			throw new Error( 'download: the browser gave no path for the file' );
		}
		bytes = await current.config.readRemoteFile( where, current.env );
		if ( ! Buffer.isBuffer( bytes ) ) {
			bytes = Buffer.from( bytes ?? '' );
		}
	} else {
		throw new Error(
			`download: ${ where || 'the file' } is not on this machine (remote browser?). ` +
				'Add readRemoteFile(remotePath, env) to demo.config.mjs to fetch its bytes.'
		);
	}
	return encoding ? bytes.toString( encoding ) : bytes;
}
