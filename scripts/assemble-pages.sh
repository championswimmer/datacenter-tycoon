#!/usr/bin/env bash
# Assembles the GitHub Pages site (#161): the 2D client at `/`, the 3D client under `/3d/` on the same origin
# (so both share one localStorage: saves, player identity, online run state).
#
#   scripts/assemble-pages.sh            build game-logic, web and web-3d, copy web-3d/dist -> web/dist/3d, then verify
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

rm -rf packages/web/dist/3d
cp -R packages/web-3d/dist packages/web/dist/3d
node packages/web-3d/scripts/check-pages-layout.mjs packages/web/dist
