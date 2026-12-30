#!/usr/bin/env bash
# Assembles the GitHub Pages site: the 3D client at `/`, the optional 2D client under `/2d/`, and a legacy `/3d/`
# redirect. All clients share one origin and therefore one save store, player identity and online run state.
#
#   scripts/assemble-pages.sh            build game-logic, web and web-3d, then assemble and verify
#   scripts/assemble-pages.sh --no-build only copy + verify (both dists already built)
#
# Both builds get the same environment (notably VITE_API_BASE_URL, which is unset => both use the
# BACKEND_API_URL constant in packages/web/src/online/backend.ts), so they talk to the same server-go API.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${1:-}" != "--no-build" ]]; then
  npm run build:logic
  npm run build -w @datacenter-tycoon/web
  npm run build -w @datacenter-tycoon/web-3d
fi

STAGED_2D=packages/web/.dist-2d
rm -rf "$STAGED_2D"
mv packages/web/dist "$STAGED_2D"
cp -R packages/web-3d/dist packages/web/dist
# The 3D build is now the production entrypoint, but the 2D package owns the shared domain, SEO and PWA assets.
cp "$STAGED_2D"/CNAME \
  "$STAGED_2D"/android-chrome-192x192.png \
  "$STAGED_2D"/android-chrome-512x512.png \
  "$STAGED_2D"/apple-touch-icon.png \
  "$STAGED_2D"/favicon-16x16.png \
  "$STAGED_2D"/og-image.jpg \
  "$STAGED_2D"/robots.txt \
  "$STAGED_2D"/site.webmanifest \
  "$STAGED_2D"/sitemap.xml \
  packages/web/dist/
mkdir -p packages/web/dist/2d
cp -R "$STAGED_2D"/. packages/web/dist/2d/
mkdir -p packages/web/dist/3d
cat > packages/web/dist/3d/index.html <<'HTML'
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta http-equiv="refresh" content="0; url=/">
    <link rel="canonical" href="/">
    <title>Datacenter Tycoon 3D</title>
  </head>
  <body><a href="/">Open Datacenter Tycoon 3D</a></body>
</html>
HTML
rm -rf "$STAGED_2D"
node packages/web-3d/scripts/check-pages-layout.mjs packages/web/dist
