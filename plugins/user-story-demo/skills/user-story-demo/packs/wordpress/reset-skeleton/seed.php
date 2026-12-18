<?php
/**
 * Starting states for the demo videos (WordPress pack skeleton). The project fills it in; it runs
 * on the disposable site only, piped by seed.sh to `wp eval-file - <op> [args]`. It refuses to run
 * on any site not marked local or development (WP_ENVIRONMENT_TYPE).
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

/**
 * Throwaway password for every seeded demo user, empty until the project sets it. Pick a fresh
 * random value for this disposable site (never a real password) and put the same value in the
 * adapter's `password` option. demo_user() sets it on existing users too: on a site shared with a
 * test suite, use the password the suite already uses for those users (and keep their display
 * names), or seed separate demo users.
 */
const DEMO_PASSWORD = '';

/**
 * User meta keys the reset deletes from every demo user, by prefix (dismissed hints, notices).
 * Users survive a reset, so their dismissals do too unless listed here. Example: array( 'myplugin_' ).
 */
const DEMO_USER_META_PREFIXES = array();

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

/** A user with the throwaway password (created or reset), with a quiet admin. */
function demo_user( $login, $role, $display_name ) {
	if ( '' === DEMO_PASSWORD ) {
		fwrite( STDERR, "seed.php: DEMO_PASSWORD is empty. Set a throwaway password for this disposable site (never a real one) and put the same value in the adapter's `password` option.\n" );
		exit( 2 );
	}
	$user = get_user_by( 'login', $login );
	$id   = $user ? $user->ID : wp_insert_user( array( 'user_login' => $login, 'user_pass' => DEMO_PASSWORD, 'user_email' => $login . '@example.org', 'role' => $role ) );
	wp_set_password( DEMO_PASSWORD, $id );
	wp_update_user( array( 'ID' => $id, 'role' => $role, 'display_name' => $display_name ) );
	// The project's per-user state from the last story (DEMO_USER_META_PREFIXES).
	foreach ( array_keys( get_user_meta( $id ) ) as $key ) {
		foreach ( DEMO_USER_META_PREFIXES as $prefix ) {
			if ( 0 === strpos( $key, $prefix ) ) {
				delete_user_meta( $id, $key );
			}
		}
	}
	// No welcome guides in the block editor, no Dashboard welcome panel, no WordPress pointers.
	update_user_meta( $id, 'wp_persisted_preferences', array( 'core/edit-post' => array( 'welcomeGuide' => false ), 'core' => array( 'welcomeGuide' => false ), '_modified' => gmdate( 'c' ) ) );
	update_user_meta( $id, 'show_welcome_panel', 0 );
	update_user_meta( $id, 'dismissed_wp_pointers', 'wp330_toolbar,wp330_saving_widgets,wp340_choose_image_from_library,wp340_customize_current_theme_link,wp350_media,wp360_revisions,wp360_locks,wp390_widgets,wp496_privacy' );
	// Optional: hide every Dashboard box (then hide the empty placeholders with the config's pageCss).
	// update_user_meta( $id, 'metaboxhidden_dashboard', array( 'dashboard_right_now', 'dashboard_activity', 'dashboard_quick_press', 'dashboard_primary', 'dashboard_site_health' ) );
	return $id;
}

/** A post created from WP-CLI, which has no current user: the author defaults to the seeded admin. */
function demo_post( $args ) {
	$admin = get_user_by( 'login', 'admin' );
	$id    = wp_insert_post( array_merge( array( 'post_status' => 'publish', 'post_author' => $admin ? (int) $admin->ID : 0 ), $args ), true );
	if ( is_wp_error( $id ) ) {
		fwrite( STDERR, 'seed.php: demo_post: ' . $id->get_error_message() . "\n" );
		exit( 1 );
	}
	return (int) $id;
}

if ( ! function_exists( 'wp_get_environment_type' ) ) {
	fwrite( STDERR, "seed.php: wp_get_environment_type() is missing: this pack needs WordPress 5.5 or newer.\n" );
	exit( 2 );
}
$env_type = wp_get_environment_type();
if ( ! in_array( $env_type, array( 'local', 'development' ), true ) ) {
	fwrite( STDERR, "seed.php: refusing to run: this site reports environment type '$env_type'. Only a disposable site marked local or development is allowed. Mark it with define( 'WP_ENVIRONMENT_TYPE', 'local' ); in its wp-config.php (wp-env already sets 'local').\n" );
	exit( 2 );
}

switch ( $op ) {
	case 'reset':
		if ( '' === DEMO_PASSWORD ) {
			fwrite( STDERR, "seed.php: DEMO_PASSWORD is empty. Set a throwaway password for this disposable site (never a real one) and put the same value in the adapter's `password` option.\n" );
			exit( 2 );
		}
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
		// Project: when this site is also the test suite's site, put back the suite's baseline for
		// every setting the reset changes outside content (theme, dev plugins, plan).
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
