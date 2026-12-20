#!/usr/bin/env bash
# Runs the visual-regression specs inside the official Playwright image of the SAME version as @playwright/test, so
# fonts, Chromium build and software-GL output match CI byte for byte (#158).
#
#   npm run test:visual:docker                       # compare against the committed baselines
#   npm run test:visual:docker -- --update-snapshots # regenerate baselines (commit e2e/visual/__screenshots__)
#
# Needs: Docker, and a built app + game-logic on the host (`npm run build:logic && npm run build:web3d` at the repo root).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
VERSION="$(node -p "require('@playwright/test/package.json').version")"
IMAGE="mcr.microsoft.com/playwright:v${VERSION}-jammy"
[ -f packages/game-logic/dist/index.js ] || { echo "Run 'npm run build:logic' first" >&2; exit 1; }
[ -f packages/web-3d/dist/index.html ] || { echo "Run 'npm run build:web3d' first" >&2; exit 1; }
docker run --rm --ipc=host --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI="${CI:-}" \
  -v "$PWD":/work -w /work/packages/web-3d "$IMAGE" \
  npx playwright test "$@"
