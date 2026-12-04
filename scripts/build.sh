#!/bin/sh
# Builds the site that gets published: only the app's own files, with a version stamped in.
# Usage: scripts/build.sh [OUT_DIR] [SRC_DIR]     (defaults: _site and the repo root)
# The version (short commit id) goes into sw.js, so every release changes the service
# worker's cache name and phones pick up the update. Saved shop data (localStorage) is never touched.
set -eu
OUT="${1:-_site}"
SRC="${2:-.}"
VERSION="${VERSION:-${CF_PAGES_COMMIT_SHA:-$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo dev)}}"
VERSION="$(printf %s "$VERSION" | cut -c1-7)"
rm -rf "$OUT"
mkdir -p "$OUT"
for f in index.html manifest.webmanifest sw.js icon-192.png icon-512.png logo.svg fonts CNAME; do
  [ -e "$SRC/$f" ] && cp -R "$SRC/$f" "$OUT/"
done
sed -i.bak "s/__VERSION__/$VERSION/g" "$OUT/sw.js" "$OUT/index.html" && rm -f "$OUT"/*.bak
# Old versions (before stamping existed) had a hard-coded cache name: make it unique too.
grep -q "$VERSION" "$OUT/sw.js" || sed -i.bak "s/const CACHE = '\([^']*\)'/const CACHE = '\1-$VERSION'/" "$OUT/sw.js" && rm -f "$OUT"/*.bak
echo "built $OUT (version $VERSION)"
