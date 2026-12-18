#!/usr/bin/env bash
# Reset runner skeleton for a disposable WordPress site (WordPress pack). Copy it to
# <demos dir>/adapter/seed.sh with seed.php beside it and fill in the marked project parts.
#
#   seed.sh profile <profile> <variant>   full reset to a starting state; prints the state as JSON
#   seed.sh restore <variant>             back to the default state after a story (remove every shim)
#   seed.sh jobs <hook…>                  run scheduled events by hook name; "prefix_*" matches a prefix
#   seed.sh versions                      WordPress, PHP, the active theme and each WP_VERSION_PLUGINS plugin
#   seed.sh <project op> [args]           anything else is passed to seed.php
#
# Every op prints one JSON line last; other output is ignored by the adapter.
#
# Environment:
#   BASE_URL  the target's URL (set by the toolkit). The script refuses (exit 2) unless the site's
#             own `home` option equals it, so a mis-pointed WP_CLI never resets another site. It also
#             refuses (exit 2) unless the site's environment type is local or development
#             (WP_ENVIRONMENT_TYPE; wp-env sets 'local'), for every op.
#   WP_CLI    the WP-CLI command prefix, word-split (default "wp"). Examples:
#               WP_CLI="wp --path=/var/www/demo"
#               WP_CLI="ssh demo-box wp --path=/srv/site"
#               WP_CLI="docker compose exec -T wordpress wp --allow-root"
#             It must pass stdin through (seed.php is piped to `wp eval-file -`).
#             Out of PHP memory on a heavier site? Call WP-CLI through PHP with a higher limit:
#               WP_CLI="npx wp-env run cli php -d memory_limit=512M /usr/local/bin/wp"
#             (wp-env swallows --help; test a prefix with `$WP_CLI option get home`.)
#   WP_VERSION_PLUGINS  plugin slugs `versions` reports, space-separated (the plugin under test
#             first); set it in the adapter's resetEnv.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
read -r -a WP_PREFIX <<< "${WP_CLI:-wp}"

# wp <args…>   WP-CLI on the target, stdout only (a wrapper's status lines on stderr stay there).
wp() { command "${WP_PREFIX[@]}" "$@"; } # `command`: the default prefix "wp" must reach the binary, not this function

# last <cmd…>   the last non-empty output line of a command (wrappers may print banners first).
last() { "$@" | tr -d '\r' | grep -v '^[[:space:]]*$' | tail -n 1; }

# php_op <args…>   run seed.php with these arguments; print its JSON line, fail when there is none.
php_op() {
	local out json
	out="$(wp eval-file - "$@" < "$HERE/seed.php" 2>&1)" || { printf '%s\n' "$out" >&2; return 1; }
	json="$(printf '%s\n' "$out" | tr -d '\r' | grep '^{' | tail -n 1 || true)"
	[ -n "$json" ] || { printf 'seed.php %s printed no JSON line:\n%s\n' "$*" "$out" >&2; return 1; }
	printf '%s\n' "$json"
}

# json_escape <text>   minimal JSON string escaping for values printed by this script.
json_escape() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

# Target identity: the site's own home URL must equal BASE_URL.
want="${BASE_URL:-}"
want="${want%/}"
[ -n "$want" ] || { echo "seed.sh: BASE_URL is not set; refusing to touch any site" >&2; exit 2; }
home="$(last wp option get home 2>/dev/null || true)"
home="${home%/}"
if [ "$home" != "$want" ]; then
	echo "seed.sh: refusing: the site WP_CLI reaches has home '${home:-<no answer>}', not BASE_URL '$want'" >&2
	# Show why (a wrong prefix, PHP out of memory, a stopped container): WP-CLI's own output, both streams.
	echo "seed.sh: \`${WP_CLI:-wp} option get home\` said:" >&2
	{ wp option get home 2>&1 || true; } | tr -d '\r' | grep -v '^[[:space:]]*$' | tail -n 15 | sed 's/^/  /' >&2 || true
	exit 2
fi

# Environment type: only a site marked local or development may be touched (WordPress 5.5+).
env_type="$(last wp eval 'echo wp_get_environment_type();' 2>/dev/null || true)"
case "$env_type" in
	local | development) ;;
	*)
		echo "seed.sh: refusing to run: this site reports environment type '${env_type:-<no answer>}'. Only a disposable site marked local or development is allowed. Mark it with define( 'WP_ENVIRONMENT_TYPE', 'local' ); in its wp-config.php (wp-env already sets 'local')." >&2
		echo "seed.sh: \`${WP_CLI:-wp} eval 'echo wp_get_environment_type();'\` said:" >&2
		{ wp eval 'echo wp_get_environment_type();' 2>&1 || true; } | tr -d '\r' | grep -v '^[[:space:]]*$' | tail -n 15 | sed 's/^/  /' >&2 || true
		exit 2
		;;
esac

case "${1:-}" in
	profile)
		profile="${2:-}"
		variant="${3:-}"
		# ---- project: validate the variant, run the base reset, then build the profile. ----
		# Example: activate your plugin and theme, then let seed.php wipe and seed:
		#   wp plugin activate my-plugin >/dev/null
		case "$profile" in
			# fresh) php_op reset >/dev/null; php_op variant "$variant" >/dev/null ;;
			*)
				echo "seed.sh: unknown profile '$profile' (fill in the profiles in seed.sh)" >&2
				exit 2
				;;
		esac
		php_op info
		;;
	restore)
		# ---- project: back to the default state, e.g. remove every must-use shim. ----
		# When this site is also the test suite's site, set back everything the reset changes
		# outside content (theme, dev plugins such as Query Monitor, plan) to the suite's baseline.
		php_op restore "${2:-}"
		;;
	jobs)
		shift
		[ $# -gt 0 ] || { echo "seed.sh: jobs needs one or more hook names (prefix_* for a prefix)" >&2; exit 2; }
		# By hook name, not --due-now: where the site cannot reach its own URL each failed cron
		# spawn holds the doing_cron lock and --due-now then skips everything.
		scheduled="$(wp cron event list --field=hook 2>/dev/null | tr -d '\r' | sort -u || true)"
		ran=()
		for want_hook in "$@"; do
			for h in $scheduled; do
				case "$want_hook" in
					*\*) [[ "$h" == "${want_hook%\*}"* ]] || continue ;;
					*) [ "$h" = "$want_hook" ] || continue ;;
				esac
				wp cron event run "$h" >/dev/null 2>&1 || { echo "seed.sh: cron event $h failed" >&2; exit 1; }
				ran+=("$h")
			done
		done
		printf '{"ok":true,"ran":"%s"}\n' "$(json_escape "${ran[*]:-}")"
		;;
	versions)
		wpv="$(last wp core version)"
		phpv="$(last wp eval 'echo PHP_VERSION;')"
		theme="$(last wp theme list --status=active --field=title) $(last wp theme list --status=active --field=version)"
		out="$(printf '"WordPress":"%s","PHP":"%s","Theme":"%s"' "$(json_escape "$wpv")" "$(json_escape "$phpv")" "$(json_escape "$theme")")"
		for slug in ${WP_VERSION_PLUGINS:-}; do
			# A slug that is not installed is reported as such; it never stops the other versions.
			title="$(last wp plugin get "$slug" --field=title 2>/dev/null || true)"
			ver="$(last wp plugin get "$slug" --field=version 2>/dev/null || true)"
			[ -n "$title" ] || title="$slug"
			[ -n "$ver" ] || ver="not installed"
			out+="$(printf ',"%s":"%s"' "$(json_escape "$title")" "$(json_escape "$ver")")"
		done
		printf '{%s}\n' "$out"
		;;
	'')
		sed -n '2,22p' "$0" >&2
		exit 2
		;;
	*)
		# ---- project ops: anything else goes to seed.php. ----
		php_op "$@"
		;;
esac
