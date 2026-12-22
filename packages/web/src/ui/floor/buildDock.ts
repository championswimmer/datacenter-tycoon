import { createContext } from "react";

/**
 * Where the floor puts its build bar. The surrounding view provides an element that is a direct child of its scroller, so
 * a sticky bar there spans the whole scrolled page (not just the floor) while still passing swipes through to it.
 * `undefined` (no provider): the floor renders the bar itself. `null`: the slot is not mounted yet.
 */
export const BuildDockContext = createContext<HTMLElement | null | undefined>(undefined);
