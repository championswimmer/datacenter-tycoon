/**
 * Dialog-aware input blocking (#144). Every shared dialog (`MoveRackModal`, `NewDatacenterModal`, `TutorialModal`, the reset and
 * audio dialogs, the HUD's own management dialogs) renders `role="dialog" aria-modal="true"`; while one is in the
 * document the canvas must not pan, zoom or pick. Checking the DOM at event time keeps the engine independent of which
 * component opened the dialog.
 */
export function isModalDialogOpen(doc: Pick<Document, "querySelector"> | undefined = typeof document === "undefined" ? undefined : document): boolean {
  return !!doc?.querySelector('[aria-modal="true"]');
}
