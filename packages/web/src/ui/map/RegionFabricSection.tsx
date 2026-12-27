import { useCallback, useMemo, useState } from "react";
import { FabricLinkError } from "@datacenter-tycoon/game-logic";
import type { Datacenter, RegionId } from "@datacenter-tycoon/game-logic";
import { useGameDispatch, useSelector } from "../../store/storeContext.js";
import { selectAllDatacenters, selectCash, selectRegionFabricSummary } from "../../store/selectors.js";
import { formatMoneyExact } from "../../store/formatMoney.js";
import styles from "./RegionPanel.module.css";

/** The region's fiber fabric: who is linked and the buttons that link more. Used by the region panel and the network exchange. */
export function RegionFabricSection({ regionId }: { regionId: RegionId }) {
  const cash = useSelector(selectCash);
  const datacenters = useSelector(selectAllDatacenters);
  const fabricSummary = useSelector((state) => selectRegionFabricSummary(state, regionId));
  const dispatch = useGameDispatch();
  const [fabricActionError, setFabricActionError] = useState<string | null>(null);
  const regionDcs = useMemo(
    () => datacenters.filter((dc) => dc.regionId === regionId),
    [datacenters, regionId],
  );

  const datacenterById = useMemo(
    () => new Map(regionDcs.map((dc) => [dc.id, dc] as const)),
    [regionDcs],
  );
  const bootstrapAnchorDcId = !fabricSummary?.active ? fabricSummary?.eligibleDcIds[0] ?? null : null;
  const canAffordFabricJoin = cash >= (fabricSummary?.joinCost ?? 0);
  const canShowFabricAffordabilityWarning = !!fabricSummary
    && !canAffordFabricJoin
    && fabricSummary.datacenters.some((datacenter) => datacenter.linkMode !== null && !datacenter.fabricConnected);
  const fabricAffordabilityWarning = fabricSummary
    ? `Need ${formatMoneyExact(fabricSummary.joinCost)} cash to create or extend the regional fabric. Current cash: ${formatMoneyExact(cash)}.`
    : null;

  const handleFabricLink = useCallback((sourceDcId: Datacenter["id"], targetDcId: Datacenter["id"]) => {
    if (!fabricSummary || cash < fabricSummary.joinCost) {
      return;
    }

    setFabricActionError(null);

    try {
      dispatch({
        type: "FabricLink",
        sourceDcId,
        targetDcId,
      });
    } catch (error) {
      if (error instanceof FabricLinkError) {
        setFabricActionError(error.message);
        return;
      }

      if (error instanceof Error) {
        setFabricActionError(error.message);
        return;
      }

      setFabricActionError("Could not update the regional fabric right now.");
    }
  }, [cash, dispatch, fabricSummary]);

  if (!fabricSummary) return null;

  return (
    <div className={styles.fabricSection}>
      <div className={styles.fabricHeaderRow}>
        <h4 className={styles.sectionTitle}>REGIONAL FABRIC</h4>
        <span className={styles.fabricState}>{fabricSummary.active ? "ACTIVE" : "INACTIVE"}</span>
      </div>
      <div className={styles.fabricMetaRow}>
        <span>Join cost ${fabricSummary.joinCost.toLocaleString()}</span>
        <span>{fabricSummary.memberDcIds.length} linked datacenters</span>
      </div>
      {fabricSummary.memberDcIds.length > 0 ? (
        <div className={styles.fabricMembers}>
          {fabricSummary.memberDcIds.map((memberDcId) => (
            <span key={memberDcId} className={styles.fabricMemberChip}>
              {datacenterById.get(memberDcId)?.name ?? memberDcId}
            </span>
          ))}
        </div>
      ) : (
        <p className={styles.fabricHint}>No datacenters are connected yet. Link two fiber-ready sites to create the region fabric.</p>
      )}
      {canShowFabricAffordabilityWarning && fabricAffordabilityWarning && (
        <p className={styles.fabricWarning}>{fabricAffordabilityWarning}</p>
      )}
      {fabricActionError && (
        <p className={styles.fabricWarning}>{fabricActionError}</p>
      )}

      <div className={styles.fabricStatusList}>
        {fabricSummary.datacenters.map((fabricDc) => {
          const dc = datacenterById.get(fabricDc.dcId);
          if (!dc) {
            return null;
          }
          const suggestedTarget = fabricDc.suggestedTargetDcId ? datacenterById.get(fabricDc.suggestedTargetDcId) : undefined;
          const canBootstrapHere = fabricDc.linkMode === "bootstrap" && bootstrapAnchorDcId === fabricDc.dcId && suggestedTarget;
          const canJoinHere = fabricDc.linkMode === "join" && suggestedTarget;
          const showAction = canBootstrapHere || canJoinHere;
          const actionLabel = canBootstrapHere
            ? `Create fabric with ${dc.name} and ${suggestedTarget?.name}`
            : canJoinHere
              ? `Connect ${dc.name} to regional fabric`
              : null;
          const actionDetail = canBootstrapHere
            ? `Bootstrap with ${suggestedTarget?.name}`
            : canJoinHere
              ? `Link via ${suggestedTarget?.name}`
              : fabricDc.fabricConnected
                ? `Connected with ${fabricDc.memberDcIds.length} sites`
                : fabricDc.linkBlockedReason;
          const actionDisabled = !canAffordFabricJoin;
          const actionDetailLabel = showAction && actionDisabled && fabricAffordabilityWarning
            ? fabricAffordabilityWarning
            : actionDetail;

          return (
            <div key={fabricDc.dcId} className={styles.fabricDcRow}>
              <div className={styles.fabricDcCopy}>
                <div className={styles.fabricDcTitleRow}>
                  <span className={styles.fabricDcName}>{dc.name}</span>
                  <span className={styles.fabricDcBadge}>
                    {fabricDc.fabricConnected ? "LINKED" : fabricDc.fabricEligible ? "FIBER READY" : "FIBER LOCKED"}
                  </span>
                </div>
                <div className={styles.fabricDcMeta}>{actionDetailLabel}</div>
              </div>
              {showAction && suggestedTarget && actionLabel && (
                <button
                  className={styles.fabricActionBtn}
                  onClick={() => handleFabricLink(canJoinHere ? suggestedTarget.id : dc.id, canJoinHere ? dc.id : suggestedTarget.id)}
                  aria-label={actionLabel}
                  disabled={actionDisabled}
                  title={actionDisabled && fabricAffordabilityWarning ? fabricAffordabilityWarning : undefined}
                >
                  {fabricSummary.active ? "CONNECT" : "CREATE"}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
