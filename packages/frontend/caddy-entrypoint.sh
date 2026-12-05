#!/bin/sh
set -euf

lowercase() {
	printf '%s' "$1" | tr 'A-Z' 'a-z'
}

escape_dots() {
	printf '%s' "$1" | sed 's/\./\\./g'
}

is_valid_domain() {
	domain=$1
	if [ -z "$domain" ] || [ "${#domain}" -gt 253 ]; then
		return 1
	fi
	case "$domain" in
		.* | *. | *..* | *[!a-z0-9.-]*) return 1 ;;
	esac
	old_ifs=$IFS
	IFS=.
	for label in $domain; do
		if [ -z "$label" ] || [ "${#label}" -gt 63 ]; then
			IFS=$old_ifs
			return 1
		fi
		case "$label" in
			-* | *-)
				IFS=$old_ifs
				return 1
				;;
		esac
	done
	IFS=$old_ifs
	return 0
}

primary=$(lowercase "${INSTANCES_DOMAIN:-}")
primary=${primary%.}
if [ -z "$primary" ] && [ -n "${DOMAIN:-}" ]; then
	domain=$(lowercase "$DOMAIN")
	primary="instances.${domain%.}"
fi
if [ -n "$primary" ] && ! is_valid_domain "$primary"; then
	echo "Invalid INSTANCES_DOMAIN: $primary" >&2
	exit 1
fi
export INSTANCES_DOMAIN="$primary"
if [ -n "$primary" ]; then
	export INSTANCES_HOST_PATTERN="(?i)\.$(escape_dots "$primary")\.?\$"
fi

alias_sites=""
alias_apex_sites=""
alias_pattern=""

for alias in $(lowercase "${INSTANCES_DOMAIN_ALIASES:-}" | tr ',' ' '); do
	alias=${alias%.}
	case "$alias" in
		"" | "$primary") continue ;;
	esac
	if ! is_valid_domain "$alias"; then
		echo "Invalid INSTANCES_DOMAIN_ALIASES entry: $alias" >&2
		exit 1
	fi
	case "$alias_sites" in
		*"//*.$alias,"* | *"//*.$alias") continue ;;
	esac
	alias_sites="$alias_sites, http://*.$alias, https://*.$alias"
	alias_apex_sites="$alias_apex_sites, http://$alias, https://$alias"
	alias_pattern="${alias_pattern:+$alias_pattern|}$(escape_dots "$alias")"
done

export INSTANCES_ALIAS_SITES="$alias_sites"
export INSTANCES_ALIAS_APEX_SITES="$alias_apex_sites"
if [ -n "$alias_pattern" ]; then
	export INSTANCES_ALIAS_HOST_PATTERN="(?i)\.($alias_pattern)\.?\$"
fi

exec "$@"
