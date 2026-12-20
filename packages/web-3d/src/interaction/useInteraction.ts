import { useSyncExternalStore } from "react";
import { interactionStore, type InteractionState, type InteractionStore } from "./interactionStore";

/** Subscribes a component to a slice of the interaction store. `select` must return a stable reference for equal data. */
export function useInteraction<T>(select: (state: InteractionState) => T, store: InteractionStore = interactionStore): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}
