#!/usr/bin/env node
/**
 * Generate assets/LICENSES.md from assets/credits.json (the single source of truth).
 *
 *   node scripts/assets/generate-licenses.mjs          # write assets/LICENSES.md
 *   node scripts/assets/generate-licenses.mjs --check  # exit 1 if the file is stale (CI / tests)
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const assetsDir = resolve(here, "../../../../assets");
const jsonPath = resolve(assetsDir, "credits.json");
const mdPath = resolve(assetsDir, "LICENSES.md");

export function renderLicenses(credits) {
  const lines = [];
  lines.push("# Asset licences");
  lines.push("");
  lines.push("<!-- GENERATED from assets/credits.json by packages/web-3d/scripts/assets/generate-licenses.mjs. Do not edit by hand. -->");
  lines.push("");
  lines.push(`All 3D models shipped with ${credits.project.name} are **procedurally generated in this repository** and are`);
  lines.push(`licensed under the repository licence (${credits.project.license}). No third-party model kit is currently used.`);
  lines.push("");
  lines.push("## Policy");
  lines.push("");
  for (const p of credits.policy) lines.push(`- ${p}`);
  lines.push("");
  lines.push("## Generated in-repo");
  lines.push("");
  lines.push("| Asset | Author | Licence | Source |");
  lines.push("|---|---|---|---|");
  for (const g of credits.generated) lines.push(`| ${g.name} — ${g.description} | ${g.author} | ${g.license} | \`${g.source}\` |`);
  lines.push("");
  lines.push("## Third-party kits");
  lines.push("");
  if (credits.thirdParty.length === 0) {
    lines.push("None. (Candidates considered and not needed: Kenney City Kits / Car Kit / Nature Kit / Mini Characters (CC0), KayKit packs, Quaternius, Poly Pizza — equivalent low-poly models are generated in code instead.)");
  } else {
    lines.push("| Pack | Author | Licence | Source | Used for |");
    lines.push("|---|---|---|---|---|");
    for (const t of credits.thirdParty) {
      lines.push(`| ${t.name} | ${t.author} | ${t.license}${t.licenseUrl ? ` ([text](${t.licenseUrl}))` : ""} | ${t.source} | ${t.usedFor ?? ""} |`);
    }
  }
  lines.push("");
  lines.push("## Adding a third-party asset");
  lines.push("");
  lines.push("1. Add an entry to `thirdParty` in `assets/credits.json` (`id`, `name`, `author`, `license`, `licenseUrl`, `source`, `usedFor`).");
  lines.push("2. Archive the licence text next to the model under `assets/licenses/<id>.txt` when the licence requires it.");
  lines.push("3. Run `npm run assets:licenses -w @datacenter-tycoon/web-3d`; CC-BY entries then appear in the in-game credits automatically.");
  lines.push("");
  return lines.join("\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const credits = JSON.parse(readFileSync(jsonPath, "utf8"));
  const text = renderLicenses(credits);
  if (process.argv.includes("--check")) {
    const current = existsSync(mdPath) ? readFileSync(mdPath, "utf8") : "";
    if (current !== text) {
      console.error("assets/LICENSES.md is out of date. Run: npm run assets:licenses -w @datacenter-tycoon/web-3d");
      process.exit(1);
    }
    console.log("assets/LICENSES.md is up to date.");
  } else {
    writeFileSync(mdPath, text);
    console.log(`Wrote ${mdPath}`);
  }
}
