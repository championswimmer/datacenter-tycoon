import { useEffect, useRef } from "react";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectActiveContracts } from "@datacenter-tycoon/web/store/selectors";
import { getActiveEngine, subscribeActiveEngine } from "../interaction/engineRegistry.js";
import type { RenderModel } from "../model/types.js";
import type { DistrictSceneModule } from "../scenes/district/districtScene.js";
import type { HallSceneModule } from "../scenes/hall/hallScene.js";
import { sceneRouteKey } from "../engine/types.js";
import { useLookSettings } from "../look/lookSettings.js";
import { LabelLayer, type LabelSpec, type ScreenRect } from "./labelLayer.js";
import { districtLabels, hallLabels } from "./labelSources.js";
import { interactionStore } from "../interaction/interactionStore.js";
import { getWorldUi } from "../scenes/world/worldUiStore.js";
import { worldRegionLabelSpecs } from "../scenes/world/worldLabelSpecs.js";
import type { WorldSceneModule } from "../scenes/world/worldScene.js";
import styles from "./Labels.module.css";

/** Elements the labels must stay clear of: every HUD panel and open dialog. */
export const OCCLUDER_SELECTOR = '[data-hud-occluder], [data-testid^="hud-panel-"], [data-testid="rack-inspector"], [data-testid="move-banner"], [aria-modal="true"] > *';

export function measureOccluders(container: HTMLElement, root: ParentNode = document): ScreenRect[] {
  const origin = container.getBoundingClientRect();
  const rects: ScreenRect[] = [];
  for (const el of root.querySelectorAll(OCCLUDER_SELECTOR)) {
    if (container.contains(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    rects.push({ left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top });
  }
  return rects;
}

/**
 * Pooled in-world labels over the canvas (#145). Lives outside the R3F tree (it is plain DOM) and follows the engine:
 * after every rendered frame it re-projects the labels (a no-op when the camera did not move) and, only when the model,
 * contracts or scene changed, rebuilds the label set. Datacenter names and alerts (repairing racks, contract breaches).
 */
export function LabelsHost({ model }: { model: RenderModel | undefined }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef(model);
  modelRef.current = model;
  const breachedKey = useSelector((state) =>
    selectActiveContracts(state)
      .filter((contract) => contract.lifecycleState === "breached" && contract.assignedDcId)
      .map((contract) => String(contract.assignedDcId))
      .sort()
      .join(","),
  );
  const breachedRef = useRef(breachedKey);
  breachedRef.current = breachedKey;
  const showBars = useLookSettings().regionBars;
  const showBarsRef = useRef(showBars);
  showBarsRef.current = showBars;
  // The label set is rebuilt on the next rendered frame; the render loop is on-demand, so ask for one.
  useEffect(() => {
    getActiveEngine()?.requestFrame();
  }, [showBars]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const layer = new LabelLayer(container, { className: styles.label });
    let occluders: ScreenRect[] = [];
    const refreshOccluders = (): void => {
      occluders = measureOccluders(container);
      layer.setOccluders(occluders);
    };
    refreshOccluders();
    let pendingRefresh = 0;
    const scheduleRefresh = (): void => {
      if (pendingRefresh) return;
      pendingRefresh = window.requestAnimationFrame(() => {
        pendingRefresh = 0;
        refreshOccluders();
      });
    };
    window.addEventListener("resize", scheduleRefresh);
    const mutations = new MutationObserver(scheduleRefresh);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });

    // Rebuild the label set only when data changed: model, breaches, scene route or the district layout.
    let lastData: readonly unknown[] = [];
    let engineUnsubscribe: (() => void) | null = null;
    const stopEngine = subscribeActiveEngine((engine) => {
      engineUnsubscribe?.();
      engineUnsubscribe = null;
      lastData = [];
      if (!engine) return;
      engineUnsubscribe = engine.frameDone.subscribe(() => {
        const model = modelRef.current;
        const module = engine.controller.activeModule;
        const route = engine.controller.route;
        if (!module || !route || !model) {
          layer.setLabels([]);
          return;
        }
        const layout = module.id === "district" ? (module as unknown as DistrictSceneModule).getLayout() : null;
        const hallDc = module.id === "hall" ? (module as unknown as HallSceneModule).getDatacenter() : null;
        // `?bench=1` swaps in the 5k-box performance scene under the id "world"; it has no regions to label.
        const worldUi = module.id === "world" && typeof (module as Partial<WorldSceneModule>).getRegionAnchor === "function" ? getWorldUi() : null;
        const hover = interactionStore.get().hover;
        const hoveredLotId = layout && hover?.kind === "infrastructure" ? hover.lotId : null;
        const data = [model, breachedRef.current, sceneRouteKey(route), layout, hallDc, worldUi, showBarsRef.current, hoveredLotId];
        if (data.some((value, i) => value !== lastData[i])) {
          lastData = data;
          const breached = new Set(breachedRef.current ? breachedRef.current.split(",") : []);
          let specs: LabelSpec[] = [];
          if (layout) specs = districtLabels(layout, model, breached, hoveredLotId);
          else if (worldUi) specs = worldRegionLabelSpecs(model, (id) => (module as unknown as WorldSceneModule).getRegionAnchor(id), worldUi, { showBars: showBarsRef.current });
          else if (hallDc) specs = hallLabels(hallDc, model.racksByDatacenter.get(hallDc.id) ?? [], breached.has(String(hallDc.id)));
          layer.setLabels(specs);
        }
        layer.update(engine.rig.camera, container.clientWidth, container.clientHeight);
      });
    });

    return () => {
      stopEngine();
      engineUnsubscribe?.();
      window.removeEventListener("resize", scheduleRefresh);
      mutations.disconnect();
      if (pendingRefresh) window.cancelAnimationFrame(pendingRefresh);
      layer.dispose();
    };
  }, []);

  return <div ref={containerRef} className={styles.layer} data-testid="label-layer" aria-hidden="true" />;
}
