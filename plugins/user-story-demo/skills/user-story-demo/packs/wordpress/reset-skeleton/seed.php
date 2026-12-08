<?php
/**
 * Starting states for the demo videos (WordPress pack skeleton). The project fills it in; it runs
 * on the disposable site only, piped by seed.sh to `wp eval-file - <op> [args]`.
 *
 *   reset            wipe the content and settings the stories touch, then seed the demo content,
 *                    the demo users (one throwaway password, set here, never a real credential)
 *                    and editor preferences (no welcome guides)
 *   variant <name>   switch the simulated plan/role: a must-use plugin shim for a paid plan, never
 *                    a real licence; the default variant removes every shim
 *   restore <name>   back to the default state after a story (at least: remove every shim)
 *   info             print IDs and state as JSON (becomes d.state in the scripts)
 *
 * Every op prints one JSON line.
 */

// phpcs:disable -- Demo tooling, not shipped.

$op = isset( $args[0] ) ? $args[0] : 'info';
$a  = array_slice( $args, 1 );

/** Must-use plugin files this tooling may write; restore removes them all. */
const DEMO_SHIMS = array( 'demo-videos-variant.php' );

/** Throwaway password for every seeded demo user (the adapter's `password` option). */
const DEMO_PASSWORD = 'change-me-demo-only';

function demo_json( $v ) {
	echo wp_json_encode( $v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) . "\n";
}

function demo_remove_shims() {
	foreach ( DEMO_SHIMS as $file ) {
		$path = WPMU_PLUGIN_DIR . '/' . $file;
		if ( file_exists( $path ) ) {
			unlink( $path );
		}
	}
}

function demo_shims_left() {
	return array_values( array_filter( DEMO_SHIMS, function ( $f ) { return file_exists( WPMU_PLUGIN_DIR . '/' . $f ); } ) );
}

/** A user with the throwaway password (created or reset). */
function demo_user( $login, $role, $display_name ) {
	$user = get_user_by( 'login', $login );
	$id   = $user ? $user->ID : wp_insert_user( array( 'user_login' => $login, 'user_pass' => DEMO_PASSWORD, 'user_email' => $login . '@example.org', 'role' => $role ) );
	wp_set_password( DEMO_PASSWORD, $id );
	wp_update_user( array( 'ID' => $id, 'role' => $role, 'display_name' => $display_name ) );
	// No welcome guides in the block editor.
	update_user_meta( $id, 'wp_persisted_preferences', array( 'core/edit-post' => array( 'welcomeGuide' => false ), 'core' => array( 'welcomeGuide' => false ), '_modified' => gmdate( 'c' ) ) );
	return $id;
}

switch ( $op ) {
	case 'reset':
		// Project: wipe what the stories touch (posts, pages, options), then seed realistic content.
		demo_user( 'admin', 'administrator', 'Site Owner' );
		demo_json( array( 'ok' => true ) );
		break;

	case 'variant':
		demo_remove_shims();
		// Project: for a paid variant write a must-use plugin into WPMU_PLUGIN_DIR (listed in DEMO_SHIMS)
		// that makes the product read that plan. Never install a real licence.
		demo_json( array( 'variant' => isset( $a[0] ) ? $a[0] : '', 'shims' => demo_shims_left() ) );
		break;

	case 'restore':
		demo_remove_shims();
		demo_json( array( 'restored' => true, 'shims' => demo_shims_left() ) );
		break;

	case 'info':
		// Project: the IDs and state scripts need (post IDs, option values).
		demo_json( array( 'shims' => demo_shims_left() ) );
		break;

	default:
		fwrite( STDERR, "seed.php: unknown op '$op'\n" );
		exit( 2 );
}
