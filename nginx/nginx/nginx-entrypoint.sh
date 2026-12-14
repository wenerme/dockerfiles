#!/bin/sh
set -eu

# Keep version and help queries usable without a writable filesystem.
if [ "$#" -eq 1 ]; then
    case "$1" in
        -h|-\?|-v|-V) exec /usr/sbin/nginx "$@" ;;
    esac
fi

prepare_dir() {
    mode=$1 owner=$2 dir=$3
    if [ -L "$dir" ]; then
        printf 'nginx: refusing to change permissions on symlink %s\n' "$dir" >&2
        exit 1
    fi
    mkdir -p "$dir"
    if [ "$(stat -c '%U:%G:%a' "$dir")" != "$owner:${mode#0}" ]; then
        chown "$owner" "$dir"
        chmod "$mode" "$dir"
    fi
}

# Alpine 3.24's nginx OpenRC script secures these directories for a root
# master. The container starts nginx directly, so apply the same permissions.
# Leave explicit non-root starts alone, as OpenRC does for the state dirs.
if [ "$(id -u)" -eq 0 ]; then
    prepare_dir 0750 root:nginx /var/lib/nginx
    prepare_dir 0710 root:nginx /var/lib/nginx/tmp
    prepare_dir 0755 root:adm /var/log/nginx
    prepare_dir 0755 root:root /run/nginx
fi

exec /usr/sbin/nginx "$@"
