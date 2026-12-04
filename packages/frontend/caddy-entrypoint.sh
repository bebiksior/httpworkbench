#!/bin/sh
# A Caddyfile cannot loop over a list, so INSTANCES_DOMAIN_ALIASES is expanded
# here into the site addresses and host pattern the Caddyfile reads.
set -eu

lowercase() {
	printf '%s' "$1" | tr 'A-Z' 'a-z'
}

primary=$(lowercase "${INSTANCES_DOMAIN:-}")
primary=${primary%.}
alias_sites=""
alias_apex_sites=""
alias_pattern=""

for alias in $(lowercase "${INSTANCES_DOMAIN_ALIASES:-}" | tr ',' ' '); do
	alias=${alias%.}
	case "$alias" in
		"" | "$primary") continue ;;
		*[!a-z0-9.-]*)
			echo "Invalid INSTANCES_DOMAIN_ALIASES entry: $alias" >&2
			exit 1
			;;
	esac
	case "$alias_sites" in
		*"//*.$alias,"* | *"//*.$alias") continue ;;
	esac
	alias_sites="$alias_sites, http://*.$alias, https://*.$alias"
	alias_apex_sites="$alias_apex_sites, http://$alias, https://$alias"
	escaped=$(printf '%s' "$alias" | sed 's/\./\\./g')
	alias_pattern="${alias_pattern:+$alias_pattern|}$escaped"
done

export INSTANCES_ALIAS_SITES="$alias_sites"
export INSTANCES_ALIAS_APEX_SITES="$alias_apex_sites"
if [ -n "$alias_pattern" ]; then
	export INSTANCES_ALIAS_HOST_PATTERN="(?i)\.($alias_pattern)\.?\$"
fi

exec "$@"
