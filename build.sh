#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then
  echo "Usage: sh build.sh /path/to/main/volume" >&2
  exit 2
fi
SONGTI_VOLUME=$(cd "$1" && pwd -P)
export SONGTI_VOLUME
cd "$(dirname "$0")"
out=$(mktemp -d ./dist.XXXXXXXX)
pnpm exec astro build --outDir "$out" >&2
chmod 755 "$out"
echo "$out"
