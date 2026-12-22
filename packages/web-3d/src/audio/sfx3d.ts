/**
 * Sound effects for 3D build-loop events (#146), on top of the web client's `attachAudioEvents` (which already plays the
 * contract accepted / completed / breached chimes, the revenue and spend blips, music and the ambient hum for every
 * client that uses the shared session — placing a rack in 3D already thuds the spend sound and the shared `placeRack` plays its own
 * click). This module adds what is specific to what the player *sees* in the 3D world: a datacenter coming up, a rack
 * failing and a repair finishing.
 *
 * `deriveSfx` is pure (previous state, next state → sounds) and gated by the same audio settings toggles the 2D client
 * uses (`master` and `sfx`).
 */
import type { GameState } from "@datacenter-tycoon/game-logic";
import { selectAudioSettings } from "@datacenter-tycoon/web/store/selectors";

export type SfxType = "success" | "error" | "click";

function repairingCount(state: GameState): number {
  let count = 0;
  for (const dc of state.datacenters) for (const placement of dc.placements) if (placement.health === "repairing") count += 1;
  return count;
}

export function deriveSfx(previous: GameState, next: GameState): SfxType[] {
  if (previous === next) return [];
  const settings = selectAudioSettings(next);
  if (!settings.master || !settings.sfx) return [];
  const sounds: SfxType[] = [];
  const prevIds = new Set(previous.datacenters.map((dc) => dc.id));
  if (next.datacenters.some((dc) => !prevIds.has(dc.id))) sounds.push("success"); // build completed
  const before = repairingCount(previous);
  const after = repairingCount(next);
  if (after > before) sounds.push("error"); // a rack failed
  else if (after < before && next.datacenters.length >= previous.datacenters.length) sounds.push("success"); // repair done
  return sounds;
}
