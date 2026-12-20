# Asset licences

<!-- GENERATED from assets/credits.json by packages/web-3d/scripts/assets/generate-licenses.mjs. Do not edit by hand. -->

All 3D models shipped with Datacenter Tycoon are **procedurally generated in this repository** and are
licensed under the repository licence (MIT). No third-party model kit is currently used.

## Policy

- Every model shipped with the 3D client is generated procedurally in code (packages/web-3d/src/render) and is licensed under the repository licence (MIT).
- Third-party models are only added when a code-generated equivalent is clearly impractical, and must be CC0, MIT, Apache-2.0, BSD, ISC or CC-BY. Anything that requires payment is never used.
- Every third-party entry needs a source URL, an author and a licence; CC-BY entries are shown in the in-game credits (they must name the author).

## Generated in-repo

| Asset | Author | Licence | Source |
|---|---|---|---|
| Procedural low-poly models — Racks, props, buildings, trees, vehicles, workers, roads and signs, generated in code. | Datacenter Tycoon contributors | MIT | `packages/web-3d/src/render` |
| Shared palette atlas — 16×16 colour swatch texture generated at runtime; colours sampled by eye from the cover art. | Datacenter Tycoon contributors | MIT | `packages/web-3d/src/render/palette.ts` |
| Sign pixel font — 5×7 bitmap glyphs for sign text, typed in-repo and turned into geometry. | Datacenter Tycoon contributors | MIT | `packages/web-3d/src/render/signText.ts` |

## Third-party kits

None. (Candidates considered and not needed: Kenney City Kits / Car Kit / Nature Kit / Mini Characters (CC0), KayKit packs, Quaternius, Poly Pizza — equivalent low-poly models are generated in code instead.)

## Adding a third-party asset

1. Add an entry to `thirdParty` in `assets/credits.json` (`id`, `name`, `author`, `license`, `licenseUrl`, `source`, `usedFor`).
2. Archive the licence text next to the model under `assets/licenses/<id>.txt` when the licence requires it.
3. Run `npm run assets:licenses -w @datacenter-tycoon/web-3d`; CC-BY entries then appear in the in-game credits automatically.
