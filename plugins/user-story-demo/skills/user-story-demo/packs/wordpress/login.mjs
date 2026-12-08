/**
 * WordPress login for the pack's `login` hook, in the fresh unrecorded context the toolkit hands
 * over. GET wp-login.php first (it sets WordPress's test cookie, without which the POST is
 * refused), then post the form from the same context so the auth cookies land in it, then load
 * the redirect and wait for the admin bar.
 *
 * The password is the throwaway one the project's reset sets for its seeded users; never log it.
 */
export async function loginWordPress( context, baseUrl, { username, password, redirectPath = '/wp-admin/profile.php', timeoutMs = 60000 } = {} ) {
	if ( ! username || ! password ) {
		throw new Error( 'login: a username and the seeded throwaway password are needed (wordpress({ password }) or users.<name>.password)' );
	}
	const base = baseUrl.replace( /\/+$/, '' );
	const page = await context.newPage();
	try {
		await page.goto( `${ base }/wp-login.php`, { waitUntil: 'domcontentloaded', timeout: timeoutMs } );
		const res = await context.request.post( `${ base }/wp-login.php`, {
			form: { log: username, pwd: password, 'wp-submit': 'Log In', testcookie: '1', redirect_to: `${ base }${ redirectPath }` },
		} );
		if ( ! res.ok() ) {
			throw new Error( `${ username }: wp-login.php answered HTTP ${ res.status() }` );
		}
		await page.goto( `${ base }${ redirectPath }`, { waitUntil: 'domcontentloaded', timeout: timeoutMs } );
		try {
			await page.locator( '#wpadminbar' ).waitFor( { timeout: timeoutMs } );
		} catch ( e ) {
			throw new Error( `${ username }: no admin bar after logging in (wrong password, or the user does not exist on this site?)` );
		}
	} finally {
		await page.close().catch( () => {} );
	}
}
