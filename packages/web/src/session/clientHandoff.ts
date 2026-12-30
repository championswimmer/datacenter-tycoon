import {
  flushSaves,
  writeSaveData,
  type StoreSession,
} from "../store/persist.js";

export type WebClient = "2d" | "3d";

export const CLIENT_HANDOFF_QUERY = "dct-resume-v1";

function hashForClient(hash: string, client: WebClient): string {
  if (client === "3d" && hash === "#/map") return "#/world";
  if (client === "2d" && (hash === "#/world" || hash.startsWith("#/region/"))) {
    return "#/map";
  }
  return hash;
}

export function buildClientHandoffUrl(
  destination: string,
  gameId: string,
  hash: string,
  client: WebClient,
): string {
  const hashIndex = destination.indexOf("#");
  const base = hashIndex >= 0 ? destination.slice(0, hashIndex) : destination;
  const existingHash = hashIndex >= 0 ? destination.slice(hashIndex) : "";
  const separator = base.includes("?") ? "&" : "?";
  const nextHash = hashForClient(hash || existingHash, client);
  return `${base}${separator}${CLIENT_HANDOFF_QUERY}=${encodeURIComponent(gameId)}${nextHash}`;
}

export function readClientHandoffGameId(
  search = window.location.search,
): string | null {
  const value = new URLSearchParams(search).get(CLIENT_HANDOFF_QUERY)?.trim();
  return value || null;
}

export function consumeClientHandoff(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(CLIENT_HANDOFF_QUERY)) return;
  url.searchParams.delete(CLIENT_HANDOFF_QUERY);
  window.history.replaceState(
    window.history.state,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export async function handoffSession(
  session: StoreSession,
  destination: string,
  client: WebClient,
  navigate: (url: string) => void = (url) => {
    window.location.assign(url);
  },
): Promise<void> {
  const state = session.store.getState();
  const verification = session.verification.getState();

  // Freeze writes from the departing client, then replace any pending snapshot with the exact state seen at click time.
  session.stopAutosave();
  writeSaveData({ state, verification });
  await flushSaves();
  navigate(buildClientHandoffUrl(destination, state.gameId, window.location.hash, client));
}
