/**
 * Block-editor helpers for story scripts. A script imports what it needs from the adapter copy
 * (`../../adapter/editor.mjs` from `<release>/scripts/`) and passes its Demo object `d`.
 *
 * The editor canvas is an iframe (`iframe[name="editor-canvas"]`). Playwright's bounding box of a
 * locator inside it is relative to the main viewport, so d.click() and d.highlight() work on it.
 */

/** The editor canvas (a frame locator). */
export function canvas( page ) {
	return page.frameLocator( 'iframe[name="editor-canvas"]' );
}

/** The post title field in the canvas. */
export function titleField( page ) {
	return canvas( page ).locator( '.editor-post-title, h1.wp-block-post-title' ).first();
}

/**
 * Open a post from a list screen (default Posts › All Posts) by clicking its title, then wait
 * until the editor is ready.
 */
export async function openFromPostsList( d, title, { listPath = '/wp-admin/edit.php' } = {} ) {
	const { page } = d;
	if ( ! page.url().includes( listPath ) ) {
		await d.goto( listPath );
	}
	await d.clickAndLoad( page.locator( '#the-list a.row-title', { hasText: title } ).first(), { pauseAfter: 200 } );
	await editorReady( d );
}

/**
 * Wait for the canvas title and the editor store to finish loading the post, then let the editor
 * settle. Does not depend on the header button's label: an unchanged draft shows a disabled
 * "Saved", an edited one "Save draft", a published post "Save" (or "Update" before WordPress 6.5).
 */
export async function editorReady( d ) {
	const { page } = d;
	await titleField( page ).waitFor( { timeout: 30000 } );
	await page.waitForFunction(
		() => {
			const ed = window.wp && window.wp.data && window.wp.data.select( 'core/editor' );
			if ( ! ed || ! ed.getCurrentPostId() ) {
				return false;
			}
			return typeof ed.__unstableIsEditorReady === 'function' ? ed.__unstableIsEditorReady() : true;
		},
		null,
		{ timeout: 30000 }
	);
	await d.settle( 800 );
}

/** Header labels that save without publishing: drafts, pending posts, published posts, older WordPress. */
const SAVE_LABEL = /^(Save draft|Save as pending|Save|Update)$/;

/**
 * The editor header's save button. With `name` it is the button with exactly that label; without
 * it, whichever save button the post shows ("Save draft", "Save as pending", "Save" or "Update",
 * never "Publish"). WordPress shows it only once there is something to save.
 */
export function saveButton( page, { name } = {} ) {
	const header = page.locator( '.editor-header, .edit-post-header' ).first();
	return ( name ? header.getByRole( 'button', { name, exact: true } ) : header.getByRole( 'button', { name: SAVE_LABEL } ) ).first();
}

/**
 * Click the save button (or `button`) and wait until the post is saved (not saving, not
 * autosaving, no unsaved changes), then point at the editor's snackbar ("Draft saved.",
 * "Post updated.", "Post published.") when it shows.
 */
export async function savePost( d, { pauseAfter = 700, button } = {} ) {
	const { page } = d;
	await d.click( button || saveButton( page ), { pauseAfter: 200 } );
	await page.waitForFunction(
		() => {
			const ed = window.wp && window.wp.data && window.wp.data.select( 'core/editor' );
			return ed && ! ed.isSavingPost() && ! ed.isAutosavingPost() && ! ed.isEditedPostDirty();
		},
		null,
		{ timeout: 20000 }
	);
	const done = page.locator( '.components-snackbar', { hasText: /updated|saved|published/i } ).first();
	if ( await done.isVisible().catch( () => false ) ) {
		await d.captionTop( true ); // the snackbar sits under the caption
		await d.highlight( done, 1000 );
	}
	await d.pause( pauseAfter );
}

/** The settings sidebar on its "Post" tab (or another tab name, for example "Page"). */
export async function selectPostTab( d, { name = 'Post' } = {} ) {
	const { page } = d;
	const tab = page.locator( '.editor-sidebar__panel-tabs, .edit-post-sidebar__panel-tabs' ).getByRole( 'tab', { name } ).first();
	if ( ( await tab.count() ) && 'true' !== ( await tab.getAttribute( 'aria-selected' ) ) ) {
		await d.click( tab, { pauseAfter: 300 } );
	}
}

/**
 * Open a document-settings panel by its title (clicking it only when it is closed) and return the
 * panel's locator. Pass `ready` (a selector inside the panel) to wait for its content.
 */
export async function openSidebarPanel( d, title, { tab = 'Post', ready } = {} ) {
	const { page } = d;
	await selectPostTab( d, { name: tab } );
	const toggle = page.locator( '.components-panel__body-toggle', { hasText: title } ).first();
	await toggle.waitFor();
	if ( 'true' !== ( await toggle.getAttribute( 'aria-expanded' ) ) ) {
		await d.click( toggle, { pauseAfter: 300 } );
	} else {
		await d.highlight( toggle, 600, { point: true } );
	}
	const panel = page.locator( '.components-panel__body', { has: toggle } ).first();
	if ( ready ) {
		await panel.locator( ready ).first().waitFor();
	}
	await d.settle( 300 );
	return panel;
}

/**
 * A new empty paragraph at the top of the content: click the post title, then End and Enter (the
 * main inserter then replaces the empty paragraph with what is chosen).
 */
export async function newLineAboveContent( d ) {
	const { page } = d;
	await d.click( titleField( page ), { pauseAfter: 200 } );
	await page.keyboard.press( 'End' );
	await page.keyboard.press( 'Enter' );
	await d.pause( 400 );
}

/** Close the main inserter panel if it is open. */
export async function closeInserter( d ) {
	const close = d.page.getByRole( 'button', { name: /Close (block )?inserter/i } ).first();
	if ( await close.isVisible().catch( () => false ) ) {
		await d.click( close, { pauseAfter: 400 } );
	}
}
