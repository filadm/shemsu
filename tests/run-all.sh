#!/bin/sh
# Runs every test against a fresh build, the same way CI does.
# Usage: sh tests/run-all.sh [OLD_REF]   OLD_REF = the version phones have now (default origin/main)
set -eu
OLD_REF="${1:-origin/main}"
git rev-parse --verify -q "$OLD_REF^{commit}" >/dev/null || OLD_REF="HEAD^"
OUT="${TEST_OUT:-test-results}"; mkdir -p "$OUT"
sh scripts/build.sh _site
node tests/serve.js _site 8765 & SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
echo "== app tests (Pixel 7) =="; node tests/e2e.js http://localhost:8765/ "$OUT"
echo "== two tabs open at once: nothing overwritten =="; node tests/multitab.js http://localhost:8765/
echo "== real-touch swipes ==";  node tests/touch.js http://localhost:8765/
echo "== usage counts: only counts, once a day, only on sefersuq.com =="; node tests/usage.js _site
echo "== money adds up to the santim (weighed items, payoffs, messages) =="; node tests/money.js http://localhost:8765/
echo "== saves survive Chrome being killed (lost localStorage writes put back) =="; node tests/durable.js http://localhost:8765/
echo "== security: page policy blocks injected script, booby-trapped backups refused =="; node tests/security.js http://localhost:8765/
echo "== swipe back / back button (Pixel 7, iPhone 14) =="; node tests/touchback.js http://localhost:8765/
if [ "$(git rev-parse "$OLD_REF^{commit}")" = "$(git rev-parse HEAD)" ]; then
  echo "== upgrade test skipped (same version as $OLD_REF) =="
else
  echo "== upgrade from $OLD_REF: data kept, new version takes over =="
  OLD_SRC="$(mktemp -d)"; OLD_SITE="$(mktemp -d)"
  git archive "$OLD_REF" | tar -x -C "$OLD_SRC"
  VERSION="$(git rev-parse "$OLD_REF^{commit}")" sh scripts/build.sh "$OLD_SITE" "$OLD_SRC"
  node tests/upgrade.js "$OLD_SITE" _site
fi
echo "ALL TESTS PASSED"
