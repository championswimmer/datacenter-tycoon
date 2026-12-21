import { useEffect, useState } from "react";
import { isModalDialogOpen } from "../engine/inputBlock.js";

/**
 * True while any `aria-modal` dialog is in the document (see `isModalDialogOpen`). Lets page-level overlays that live
 * outside the HUD (the session notice banner) step aside instead of covering a dialog's header and close button.
 */
export function useModalDialogOpen(): boolean {
  const [open, setOpen] = useState(() => isModalDialogOpen());
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return undefined;
    const update = (): void => setOpen(isModalDialogOpen());
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return open;
}
