/**
 * The demo overlay: title card, captions, cursor and ripple, highlight box, check badges and the
 * end card, drawn in one element inside a closed shadow root with pointer-events: none, so page
 * scripts and Playwright locators never see it.
 *
 * overlayInit() is serialised into every document of the recording context (addInitScript), so
 * it must stay self-contained: no references to anything outside its own body except `names`
 * (OVERLAY_NAMES plus `pageCss`, the config's page CSS).
 *
 * The host is a manual popover, so it sits in the browser's top layer: a modal <dialog>, a page
 * popover or a fullscreen element would otherwise draw over it whatever its z-index. It is shown
 * again whenever one of those opens, so it stays the topmost entry.
 */

export const OVERLAY_NAMES = Object.freeze( { host: 'usd-overlay', global: '__usdDemo', stateKey: '__usdDemoState' } );

/** HTML-escape text before it goes into overlay markup. */
export const esc = ( s ) => String( s ?? '' ).replace( /[&<>"']/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ c ] ) );

export function overlayInit( names ) {
	if ( window.top !== window ) {
		return;
	}
	const KEY = names.stateKey;
	// State that must survive a page load (caption, cursor position, active user) lives in
	// sessionStorage, which is per tab and cleared with the context.
	const read = () => {
		try {
			return JSON.parse( window.sessionStorage.getItem( KEY ) ) || {};
		} catch ( e ) {
			return {};
		}
	};
	const write = ( patch ) => {
		try {
			window.sessionStorage.setItem( KEY, JSON.stringify( { ...read(), ...patch } ) );
		} catch ( e ) {}
	};
	let root = null;
	let host = null;
	let pageStyle = null;
	const $ = ( sel ) => ( root ? root.querySelector( sel ) : null );
	const css = `
		:host { all: initial; }
		* { box-sizing: border-box; }
		.layer { position: fixed; inset: 0; pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
		.cursor { position: absolute; left: 0; top: 0; width: 26px; height: 32px; transform: translate(-100px, -100px); transition-property: transform; transition-timing-function: cubic-bezier(.4,0,.2,1); filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); z-index: 5; }
		.ripple { position: absolute; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%; border: 3px solid #2f5bea; background: rgba(47,91,234,.18); animation: rip .55s ease-out forwards; z-index: 4; }
		@keyframes rip { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.6); opacity: 0; } }
		.caption { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); max-width: 1000px; padding: 12px 22px; border-radius: 12px; background: rgba(17,24,39,.88); color: #fff; font-size: 21px; line-height: 1.3; font-weight: 600; letter-spacing: .01em; box-shadow: 0 6px 24px rgba(0,0,0,.25); opacity: 0; transition: opacity .25s, top .25s, bottom .25s; white-space: nowrap; z-index: 3; }
		.caption.on { opacity: 1; }
		.caption.top { bottom: auto; top: 44px; }
		.caption b { color: #9db4ff; font-weight: 700; margin-right: 2px; }
		.toasts { position: absolute; right: 18px; bottom: 96px; display: flex; flex-direction: column-reverse; gap: 8px; align-items: flex-end; z-index: 3; }
		.toast { padding: 8px 14px; border-radius: 999px; font-size: 15px; font-weight: 600; color: #fff; background: rgba(21,128,61,.94); box-shadow: 0 4px 14px rgba(0,0,0,.2); animation: toast 2.6s ease forwards; }
		.toast.fail { background: rgba(185,28,28,.95); animation-duration: 4s; }
		@keyframes toast { 0% { opacity: 0; transform: translateY(-6px); } 10% { opacity: 1; transform: none; } 80% { opacity: 1; } 100% { opacity: 0; } }
		.hl { position: absolute; border: 3px solid #2f5bea; border-radius: 6px; box-shadow: 0 0 0 4px rgba(47,91,234,.22); opacity: 0; transition: opacity .25s; z-index: 2; }
		.hl.on { opacity: 1; }
		.card { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(15,23,42,.72); backdrop-filter: blur(5px); opacity: 0; transition: opacity .4s; z-index: 6; }
		.card.on { opacity: 1; }
		.card .box { min-width: 640px; max-width: 900px; padding: 40px 56px; border-radius: 18px; background: #fff; color: #111827; box-shadow: 0 20px 60px rgba(0,0,0,.35); text-align: left; }
		.card .id { display: inline-block; padding: 4px 12px; border-radius: 999px; background: #2f5bea; color: #fff; font-size: 16px; font-weight: 700; letter-spacing: .04em; }
		.card h1 { margin: 16px 0 10px; font-size: 38px; line-height: 1.15; font-weight: 750; }
		.card p { margin: 0; font-size: 19px; color: #4b5563; }
		.card .ok { color: #15803d; } .card .bad { color: #b91c1c; }
		.card ul { margin: 14px 0 0; padding-left: 20px; font-size: 16px; color: #374151; }
		/* Narrow viewport (story.viewport, e.g. a phone): the card fits the width, captions wrap. */
		@media (max-width: 640px) {
			.caption { width: max-content; max-width: calc(100vw - 24px); bottom: 16px; padding: 9px 14px; font-size: 16px; white-space: normal; text-align: center; }
			.caption.top { top: 12px; }
			.toasts { right: 10px; bottom: 112px; }
			.toast { font-size: 13px; padding: 6px 11px; }
			.card .box { min-width: 0; width: calc(100vw - 32px); padding: 26px 22px; }
			.card h1 { font-size: 26px; }
			.card p { font-size: 15px; }
			.card ul { font-size: 14px; }
		}
	`;
	const cursorSvg = '<svg width="26" height="32" viewBox="0 0 26 32" xmlns="http://www.w3.org/2000/svg"><path d="M2 2 L2 26 L8.5 20 L13 30 L17.5 28 L13 18.5 L22 18.5 Z" fill="#fff" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>';

	// Put the host on top of the top layer (hide, then show again moves it to the end). Where
	// popovers are missing, the z-index still covers everything outside the top layer.
	function lift() {
		if ( ! host || ! host.isConnected || typeof host.showPopover !== 'function' ) {
			return;
		}
		try {
			if ( host.matches( ':popover-open' ) ) {
				host.hidePopover();
			}
			host.showPopover();
		} catch ( e ) {}
	}

	function mount() {
		if ( ! document.documentElement ) {
			return !! root;
		}
		if ( root ) {
			// The app removed the host element (for example by replacing <html> children): put it back.
			if ( ! pageStyle.isConnected ) {
				document.documentElement.appendChild( pageStyle );
			}
			if ( ! host.isConnected ) {
				document.documentElement.appendChild( host );
				lift();
			}
			return true;
		}
		// The host is a popover, so it gets a ::backdrop: keep it clear of any page rule such as
		// `::backdrop { background: … }`. Then the config's page CSS, in place before the page paints.
		pageStyle = document.createElement( 'style' );
		pageStyle.textContent = `${ names.host }::backdrop { background: none !important; backdrop-filter: none !important; }\n${ names.pageCss || '' }`;
		document.documentElement.appendChild( pageStyle );
		host = document.createElement( names.host );
		host.setAttribute( 'aria-hidden', 'true' );
		// The box reset keeps a popover's own styles (border, padding, fit-content size) off the layer.
		host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;';
		if ( typeof host.showPopover === 'function' ) {
			host.popover = 'manual';
		}
		// Closed: page scripts get null from host.shadowRoot and cannot reach or restyle it.
		root = host.attachShadow( { mode: 'closed' } );
		root.innerHTML = `<style>${ css }</style><div class="layer"><div class="hl"></div><div class="caption"></div><div class="toasts"></div><div class="cursor">${ cursorSvg }</div><div class="card"></div></div>`;
		document.documentElement.appendChild( host );
		lift();
		const s = read();
		if ( s.caption ) {
			api.caption( s.caption, s.captionTop, true );
		}
		if ( typeof s.x === 'number' ) {
			api.cursor( s.x, s.y, 0 );
		}
		return true;
	}

	const api = {
		ready: () => mount(),
		// `html` is built by the recorder from escaped text.
		caption( html, top = false, restoring = false ) {
			mount();
			const el = $( '.caption' );
			if ( ! el ) {
				return;
			}
			if ( ! restoring ) {
				write( { caption: html, captionTop: !! top } );
			}
			el.innerHTML = html || '';
			el.classList.toggle( 'top', !! top );
			el.classList.toggle( 'on', !! html );
		},
		captionTop( top ) {
			mount();
			const el = $( '.caption' );
			if ( el ) {
				el.classList.toggle( 'top', !! top );
			}
			write( { captionTop: !! top } );
		},
		cursor( x, y, ms ) {
			mount();
			const el = $( '.cursor' );
			if ( ! el ) {
				return;
			}
			el.style.transitionDuration = ms + 'ms';
			// The arrow's tip is at (2, 2) of the SVG.
			el.style.transform = `translate(${ x - 2 }px, ${ y - 2 }px)`;
			write( { x, y } );
		},
		ripple( x, y ) {
			mount();
			const layer = $( '.layer' );
			if ( ! layer ) {
				return;
			}
			const r = document.createElement( 'div' );
			r.className = 'ripple';
			r.style.left = x + 'px';
			r.style.top = y + 'px';
			layer.appendChild( r );
			setTimeout( () => r.remove(), 700 );
		},
		toast( text, ok ) {
			mount();
			const box = $( '.toasts' );
			if ( ! box ) {
				return;
			}
			const t = document.createElement( 'div' );
			t.className = 'toast' + ( ok ? '' : ' fail' );
			t.textContent = ( ok ? '✓ ' : '✗ ' ) + text;
			box.appendChild( t );
			setTimeout( () => t.remove(), ok ? 2700 : 4100 );
		},
		highlight( rect ) {
			mount();
			const el = $( '.hl' );
			if ( ! el ) {
				return;
			}
			if ( ! rect ) {
				el.classList.remove( 'on' );
				return;
			}
			const pad = 6;
			Object.assign( el.style, { left: rect.x - pad + 'px', top: rect.y - pad + 'px', width: rect.width + 2 * pad + 'px', height: rect.height + 2 * pad + 'px' } );
			el.classList.add( 'on' );
		},
		card( html ) {
			mount();
			const el = $( '.card' );
			if ( ! el ) {
				return;
			}
			if ( html ) {
				el.innerHTML = `<div class="box">${ html }</div>`;
				el.classList.add( 'on' );
			} else {
				el.classList.remove( 'on' );
			}
		},
		// Saved and restored by switchUser around clearing session storage.
		getState: () => read(),
		setState: ( s ) => write( s || {} ),
	};
	// Not configurable or writable: page scripts cannot replace or delete the API.
	try {
		Object.defineProperty( window, names.global, { value: api, configurable: false, writable: false } );
	} catch ( e ) {}
	if ( ! mount() ) {
		const mo = new MutationObserver( () => {
			if ( mount() ) {
				mo.disconnect();
			}
		} );
		mo.observe( document, { childList: true, subtree: true } );
	}
	// Something entered the top layer: a modal dialog (its open attribute), a page popover (toggle
	// events, caught on the way down) or a fullscreen element. Lift the overlay above it.
	new MutationObserver( ( records ) => {
		if ( records.some( ( r ) => r.target.localName === 'dialog' && r.target.hasAttribute( 'open' ) ) ) {
			lift();
		}
	} ).observe( document, { subtree: true, attributes: true, attributeFilter: [ 'open' ] } );
	document.addEventListener(
		'toggle',
		( e ) => {
			if ( e.target !== host && e.newState === 'open' ) {
				lift();
			}
		},
		true
	);
	document.addEventListener( 'fullscreenchange', () => lift(), true );
}
