#!/bin/sh
set -eu

# Git invokes these hooks from the root of the current checkout.
driver="$(git config --local --get agentic.gitHookDriver || true)"
if [ -z "$driver" ] || [ ! -f "$driver" ]; then
    printf >&2 '[%s] Configure agentic.gitHookDriver with the repository gate entry point.\n' "$1"
    exit 1
fi
exec sh "./$driver" "$@"
