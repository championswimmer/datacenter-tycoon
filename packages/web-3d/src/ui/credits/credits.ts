/**
 * Asset credits (#122). The data lives in `assets/credits.json` (the single source of truth, from which
 * `assets/LICENSES.md` is generated); this module only types and groups it for the in-game credits screen.
 */
import creditsJson from "@assets/credits.json";

export interface GeneratedCredit {
  id: string;
  name: string;
  description: string;
  author: string;
  license: string;
  source: string;
}

export interface ThirdPartyCredit {
  id: string;
  name: string;
  author: string;
  license: string;
  licenseUrl?: string;
  source: string;
  usedFor?: string;
}

export interface CreditsData {
  project: { name: string; license: string; licenseUrl: string };
  policy: string[];
  generated: GeneratedCredit[];
  thirdParty: ThirdPartyCredit[];
}

export const credits = creditsJson as unknown as CreditsData;

/** Licences that legally require showing the author's name (attribution). */
const ATTRIBUTION_LICENSE = /^CC[- ]BY(?!-?0)/i;

export function requiresAttribution(license: string): boolean {
  return ATTRIBUTION_LICENSE.test(license.trim());
}

/** Third-party entries that must be credited in-game (CC-BY family). */
export function attributionCredits(data: CreditsData = credits): ThirdPartyCredit[] {
  return data.thirdParty.filter((t) => requiresAttribution(t.license));
}

/** Validation used by tests: every third-party entry names an author, a licence and a source. */
export function validateCredits(data: CreditsData = credits): string[] {
  const problems: string[] = [];
  for (const t of data.thirdParty) {
    if (!t.author?.trim()) problems.push(`${t.id}: missing author`);
    if (!t.license?.trim()) problems.push(`${t.id}: missing license`);
    if (!t.source?.trim()) problems.push(`${t.id}: missing source`);
    if (requiresAttribution(t.license) && !t.licenseUrl) problems.push(`${t.id}: CC-BY entries need a licenseUrl`);
  }
  return problems;
}
