#!/usr/bin/env bash
# curl for the make targets that call a board: passes its arguments on as they are. The board's URL is the last one.
#
# TOKEN in the environment is an API token of the board (docs/security.md). It goes along as a Bearer header, which curl
# reads from a file descriptor: an argument would show in the process list.
set -euo pipefail

TOKEN=${TOKEN:-}

call() {
    if [[ -n $TOKEN ]]; then
        curl -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") "$@"
    else
        curl "$@"
    fi
}

# Says so when the login is why the board refused. Asked for separately: a board that refuses an upload can close the
# connection before curl has read the 401.
explain_refusal() {
    local url=$1 state
    local host=${url#http://}

    state=$(call -s --max-time 5 "http://${host%%/*}/auth/state") || return 0
    if [[ $state != *'"enabled":true'* || $state != *'"authenticated":false'* ]]; then
        return 0
    fi
    if [[ $state == *'"problem":"storage"'* ]]; then
        printf '\nThe board is locked, for a TOKEN too: its settings storage did not start. Type "auth reset" on its USB' >&2
        echo ' console (docs/troubleshooting.md, "storage unavailable").' >&2
        return 0
    fi
    if [[ -n $TOKEN ]]; then
        printf '\nThe board does not know this TOKEN.' >&2
    else
        printf '\nThis board needs a login: run the command again with TOKEN=<API token>.' >&2
    fi
    echo " Create one on its System > Security page (docs/security.md)." >&2
}

if [[ -n $TOKEN && ! $TOKEN =~ ^otbr_[A-Za-z0-9_-]{43}$ ]]; then
    echo "TOKEN is not an API token of a board (otbr_ and 43 characters). Empty it (TOKEN=) to send none." >&2
    exit 2
fi

status=0
call "$@" || status=$?
case $status in
22 | 52 | 55 | 56) explain_refusal "${!#}" ;; # an HTTP error, or the connection ended early
esac
exit "$status"
