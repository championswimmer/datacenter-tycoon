import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectAllDatacenters, selectRegions } from "@datacenter-tycoon/web/store/selectors";
import { scenePickKey } from "../../engine/scenePick.js";
import { navigateToScene } from "../../engine/routes.js";
import { isModalDialogOpen } from "../../engine/inputBlock.js";
import { sceneRouteKey, type SceneRoute } from "../../engine/types.js";
import { interactionStore } from "../../interaction/interactionStore.js";
import { routePick } from "../../interaction/routePick.js";
import { useInteraction } from "../../interaction/useInteraction.js";
import { requestBuildDatacenter } from "../../scenes/district/districtEvents.js";
import { activeKeyFor, buildSelectionList, nextIndex, type SelectionItem } from "./selectionItems.js";
import styles from "./SelectionList.module.css";

export interface SelectionListProps {
  route: SceneRoute;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/**
 * Keyboard and screen-reader route to everything the pointer can pick (#160). A listbox of the current scene's regions,
 * datacenters, or hall slots (racks and empty slots): arrows move a cursor that shows up as the 3D hover frame, Enter
 * does what a click does (via `routePick`: open the district / hall, the build dialog, the rack picker, the inspector),
 * and a canvas click moves the cursor here. `L` opens it from anywhere; Escape closes the picker / inspector, then the list.
 */
export function SelectionList({ route }: SelectionListProps) {
  const regions = useSelector(selectRegions);
  const datacenters = useSelector(selectAllDatacenters);
  const interaction = useInteraction((state) => state);
  const list = useMemo(() => buildSelectionList(route, { regions, datacenters }), [route, regions, datacenters]);
  const routeKey = sceneRouteKey(route);

  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const optionId = (key: string): string => `${baseId}-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const items = list.items;
  const foundIndex = activeKey ? items.findIndex((entry) => entry.key === activeKey) : -1;
  const activeIndex = foundIndex >= 0 ? foundIndex : 0;
  const activeItem: SelectionItem | undefined = items[activeIndex];

  // A new scene is a new list.
  useEffect(() => setActiveKey(null), [routeKey]);

  // The 3D side → list: a clicked rack / datacenter, the slot the picker is open for, or the hovered thing moves the cursor.
  const syncedKey = activeKeyFor(interaction);
  useEffect(() => {
    if (syncedKey && items.some((entry) => entry.key === syncedKey)) setActiveKey(syncedKey);
  }, [syncedKey, items]);

  const focusList = useCallback(() => window.requestAnimationFrame(() => listRef.current?.focus()), []);

  // `L` toggles from anywhere outside inputs and dialogs.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key.toLowerCase() !== "l" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || isModalDialogOpen()) return;
      event.preventDefault();
      if (open && document.activeElement !== listRef.current) focusList();
      else setOpen((value) => !value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, focusList]);

  useEffect(() => {
    if (open) focusList();
  }, [open, focusList]);

  // Keep the cursor visible.
  useEffect(() => {
    if (!open || !activeItem) return;
    document.getElementById(optionId(activeItem.key))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeItem?.key]);

  // The rack picker (a modal) closed and took focus with it: give it back to the list.
  const hadPlacement = useRef(false);
  useEffect(() => {
    const has = interaction.placement !== null;
    if (hadPlacement.current && !has && open && (!document.activeElement || document.activeElement === document.body)) focusList();
    hadPlacement.current = has;
  }, [interaction.placement, open, focusList]);

  const showCursor = useCallback((entry: SelectionItem | undefined) => {
    interactionStore.setHover(entry?.pick ?? null);
  }, []);

  const activate = useCallback(
    (entry: SelectionItem) => {
      setActiveKey(entry.key);
      routePick(entry.pick, route.scene, interactionStore.get(), interactionStore, { navigate: (next) => navigateToScene(next), requestBuild: requestBuildDatacenter });
    },
    [route.scene],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = nextIndex(event.key, activeIndex, items.length, list.columns);
    if (target !== null) {
      event.preventDefault();
      const entry = items[target];
      if (entry) {
        setActiveKey(entry.key);
        showCursor(entry);
      }
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && activeItem) {
      event.preventDefault();
      activate(activeItem);
    } else if (event.key === "Escape") {
      event.preventDefault();
      const state = interactionStore.get();
      if (state.placement) interactionStore.closePlacement();
      else if (state.selection) interactionStore.select(null);
      else {
        setOpen(false);
        toggleRef.current?.focus();
      }
    }
  };

  const announcement = useMemo(() => {
    const placement = interaction.placement;
    if (placement) {
      const slot = items.find((entry) => entry.key === `slot:${placement.datacenterId}:${placement.row}:${placement.position}`);
      return `Choosing a rack for ${slot?.label.replace(/: empty$/, "") ?? "the slot"}.`;
    }
    const selection = interaction.selection;
    if (selection?.kind === "rack") {
      const entry = items.find((candidate) => candidate.key === `rack:${selection.datacenterId}:${selection.rackId}`);
      return `Selected ${entry?.label ?? "rack"}. The rack inspector is open.`;
    }
    return interaction.notice ?? "";
  }, [interaction.placement, interaction.selection, interaction.notice, items]);

  const chosenKey = activeKeyFor({ selection: interaction.selection, placement: interaction.placement, hover: null });
  const panelId = `${baseId}-panel`;
  return (
    <div className={styles.root} data-testid="selection-list">
      <button
        ref={toggleRef}
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-keyshortcuts="L"
        onClick={() => setOpen((value) => !value)}
      >
        Selection list
      </button>
      <div role="status" aria-live="polite" className="sr-only" data-testid="selection-status">
        {announcement}
      </div>
      {open && (
        <div id={panelId} className={styles.panel}>
          <h2 className={styles.heading} id={`${baseId}-heading`}>
            {list.heading}
          </h2>
          <p className={styles.hint}>Arrow keys move, Enter selects, Esc goes back.</p>
          <ul
            ref={listRef}
            role="listbox"
            tabIndex={0}
            className={styles.list}
            aria-labelledby={`${baseId}-heading`}
            aria-activedescendant={activeItem ? optionId(activeItem.key) : undefined}
            onKeyDown={onKeyDown}
            onFocus={() => showCursor(activeItem)}
            onBlur={() => {
              // Only drop the hover frame this list drew.
              if (activeItem && scenePickKey(interactionStore.get().hover) === activeItem.key) interactionStore.setHover(null);
            }}
          >
            {items.map((entry, index) => (
              <li
                key={entry.key}
                id={optionId(entry.key)}
                role="option"
                aria-selected={entry.key === chosenKey}
                data-active={index === activeIndex}
                className={styles.option}
                onClick={() => {
                  listRef.current?.focus();
                  activate(entry);
                }}
              >
                <span>{entry.label}</span>
                {entry.detail && <span className={styles.detail}>{entry.detail}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
