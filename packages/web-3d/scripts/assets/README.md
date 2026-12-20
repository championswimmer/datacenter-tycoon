# 3D asset pipeline (#120)

Every model in the 3D client is **generated in code** (`src/render`, palette-coloured, one shared material), so the
shipped asset weight today is **0 bytes of glTF**. This folder holds the pipeline for the day a hand-made piece is worth
having, plus the guards that keep downloads small.

| Command (from repo root) | What it does |
|---|---|
| `npm run assets:check -w @datacenter-tycoon/web-3d` | Sums `public/**/*.{glb,gltf,bin,ktx2,webp,png,jpg,…}` and fails above **8 MiB** (`ASSET_BUDGET_BYTES` overrides). Also enforced by the web-3d unit tests and the PR workflow. |
| `npm run assets:optimize -w @datacenter-tycoon/web-3d` | glTF-Transform pass over `assets-src/**/*.glb` → `public/models/**/*.glb` (dedup, weld, palette, instance, join, meshopt, WebP). No-op while `assets-src/` is empty. Add `--dry-run` to list inputs. |
| `npm run assets:licenses -w @datacenter-tycoon/web-3d` | Regenerates `assets/LICENSES.md` from `assets/credits.json`. `-- --check` fails if stale (also run by a unit test). |
| `blender -b piece.blend -P scripts/assets/export_blend.py -- --out assets-src/props/piece.glb` | Headless Blender export template (see the docstring for the conventions). |

## Adding a hand-made / third-party model

1. Prefer a code-generated builder in `src/render` (see `packages/web-3d/AGENTS.md`). Only go further if that is impractical.
2. Export a GLB (Blender script above, or an unmodified CC0 kit file) into `packages/web-3d/assets-src/<group>/`.
3. Recolour to the palette atlas (UVs onto swatch cells) so the model shares the palette material.
4. `npm run assets:optimize -w @datacenter-tycoon/web-3d`, commit both the source and `public/models/*`.
5. Add the source, author and licence to `assets/credits.json`, run `assets:licenses`, archive the licence text in `assets/licenses/` when it requires it.
6. `npm run assets:check -w @datacenter-tycoon/web-3d` must still pass.

`@gltf-transform/cli` is intentionally **not** a dependency: it pulls in native image encoders (sharp). The optimise script
runs it through `npx` (pinned major) only when there is something to optimise.
