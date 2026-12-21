import { useEffect, useState } from "react";
import { selectActiveContractViews, selectMarketContractViews, type AssignedContractView } from "@datacenter-tycoon/web/store/selectors";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { setHighlightedContract, setWorldUi, useWorldUi } from "../../scenes/world/worldUiStore.js";
import styles from "./WorldHud.module.css";

interface HintItem {
  id: string;
  name: string;
  source: "market" | "active";
  view: Pick<AssignedContractView, "affinity">;
}

/**
 * Contract region-affinity hints (#128). Picking a contract (here, or from any panel that calls `setHighlightedContract`)
 * highlights the regions it allows on the map. The allowed set and its copy come straight from the canonical affinity view
 * (`selectContractAffinityView` via the contract views the contracts dialog also renders) — never rebuilt locally.
 */
export function ContractHints() {
  const market = useSelector(selectMarketContractViews);
  const active = useSelector(selectActiveContractViews);
  const highlightedId = useWorldUi((s) => s.highlightedContractId);
  const [open, setOpen] = useState(false);

  const items: HintItem[] = [
    ...active.map((v) => ({ id: String(v.contract.id), name: v.contract.name, source: "active" as const, view: v })),
    ...market.map((v) => ({ id: String(v.contract.id), name: v.contract.name, source: "market" as const, view: v })),
  ];
  const highlighted = items.find((item) => item.id === highlightedId) ?? null;

  // Resolve the viewed contract to allowed regions for the scene. Unrestricted contracts have no region hint.
  const allowedKey = highlighted?.view.affinity.restricted ? highlighted.view.affinity.allowedRegionIds.join(",") : null;
  useEffect(() => {
    setWorldUi({ highlightedRegionIds: allowedKey === null ? null : allowedKey.split(",").filter(Boolean) });
  }, [allowedKey]);
  // A contract that left the market / active list stops being highlighted.
  useEffect(() => {
    if (highlightedId && !highlighted) setHighlightedContract(null);
  }, [highlightedId, highlighted]);

  return (
    <div className={styles.hints} data-testid="contract-hints" data-hud-occluder="">
      <button type="button" className={styles.chip} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Contract hints {highlighted ? "●" : ""}
      </button>
      {open && (
        <ul className={styles.hintList} aria-label="Contracts">
          {items.length === 0 && <li className={styles.hintEmpty}>No contracts to show.</li>}
          {items.map((item) => (
            <li key={`${item.source}-${item.id}`}>
              <button
                type="button"
                className={styles.hintItem}
                aria-pressed={item.id === highlightedId}
                title={item.name}
                onClick={() => setHighlightedContract(item.id === highlightedId ? null : item.id)}
              >
                <span className={styles.hintName}>{item.name}</span>
                <span className={styles.hintBadges}>
                  {item.source === "active" && (
                    <span className={styles.hintBadge} data-scope="active">
                      ACTIVE
                    </span>
                  )}
                  <span className={styles.hintBadge} data-scope={item.view.affinity.key ?? "any"}>
                    {item.view.affinity.badgeLabel}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {highlighted && (
        <p className={styles.hintBanner} role="status" data-testid="contract-hint-banner">
          <strong>{highlighted.name}</strong>
          <span>
            {highlighted.view.affinity.restricted
              ? `Allowed regions: ${highlighted.view.affinity.allowedRegions.join(", ")}`
              : "Any region"}
          </span>
        </p>
      )}
    </div>
  );
}
