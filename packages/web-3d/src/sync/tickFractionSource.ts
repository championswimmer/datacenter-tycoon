import { getTickFraction, subscribeTickFraction } from "@datacenter-tycoon/web/store/tickFractionStore";
import type { TickFractionSource } from "./animationClock.js";

/** The app's real source: the 2D client's `tickFractionStore`, read outside React. */
export const tickFractionStoreSource: TickFractionSource = {
  get: getTickFraction,
  subscribe: subscribeTickFraction,
};
