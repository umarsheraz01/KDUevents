#!/usr/bin/env bash
# Publishes the student/admin portal to https://portal.kduevents.co.kr
#
# The portal is edited in this project (login.html, signup.html, reset-password.html,
# student-portal.html, admin-portal.html, portal.html, css/portal.css, js/portal/).
# This script copies those files into a small separate site and pushes it to
# the "kdu-portal" GitHub repo, which GitHub Pages serves on the subdomain.
#
# Usage (from the project folder):   bash scripts/deploy-portal.sh
#
# One-time setup before the first run (see README "Separate portal address"):
#   1. On GitHub create an EMPTY repo named "kdu-portal" (no README).
#   2. At your domain provider add a DNS record:  CNAME  portal  ->  umarsheraz01.github.io
#   3. After the first run: kdu-portal repo → Settings → Pages → Branch "main" / root,
#      Custom domain "portal.kduevents.co.kr", then tick "Enforce HTTPS".
set -euo pipefail

PORTAL_DOMAIN="portal.kduevents.co.kr"
MAIN_SITE="https://kduevents.co.kr/"
PORTAL_REPO="https://github.com/umarsheraz01/kdu-portal.git"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Stop early with a clear message if the GitHub repo hasn't been created yet
if ! git ls-remote "$PORTAL_REPO" >/dev/null 2>&1; then
  echo "The GitHub repo $PORTAL_REPO doesn't exist yet (or you can't push to it)."
  echo "Create an EMPTY repo named kdu-portal on GitHub, then run this script again."
  exit 1
fi
OUT="$ROOT/.portal-build"

echo "Building portal site..."
rm -rf "$OUT"
mkdir -p "$OUT"

# Files the portal needs
mkdir -p "$OUT/css" "$OUT/js/portal"
cp "$ROOT/css/portal.css" "$OUT/css/"
cp "$ROOT/js/config.js" "$OUT/js/"
cp "$ROOT"/js/portal/*.js "$OUT/js/portal/"
mkdir -p "$OUT/assets"
cp "$ROOT/assets/logo.svg" "$ROOT/assets/kdu-login.jpg" "$OUT/assets/"
# Pictures used by the portal's built-in example events (shown if the server is unreachable)
cp "$ROOT/assets/WhatsApp Image 2026-10-12 at 11.01.35.jpeg" "$ROOT/assets/WhatsApp Image 2026-10-12 at 11.01.37.jpeg" "$OUT/assets/"

# The portal pages. Links back to "index.html" (the main site) must point to the main domain.
for page in login signup reset-password student-portal admin-portal; do
  sed 's#href="index.html"#href="'"$MAIN_SITE"'"#g' "$ROOT/$page.html" > "$OUT/$page.html"
done
# portal.html (forwards to login / the portal) becomes the home page of the subdomain
cp "$ROOT/portal.html" "$OUT/index.html"
cp "$ROOT/portal.html" "$OUT/404.html"

echo "$PORTAL_DOMAIN" > "$OUT/CNAME"
touch "$OUT/.nojekyll"

# Push the built site to the portal repo
cd "$OUT"
git init -q -b main
git add -A
git -c user.name="$(git -C "$ROOT" config user.name)" -c user.email="$(git -C "$ROOT" config user.email)" \
  commit -q -m "Publish portal from KDUevents ($(git -C "$ROOT" rev-parse --short HEAD))"
echo "Pushing to $PORTAL_REPO ..."
git push -q --force "$PORTAL_REPO" main
cd "$ROOT"
rm -rf "$OUT"
echo "Done. Live at https://$PORTAL_DOMAIN in about a minute."
