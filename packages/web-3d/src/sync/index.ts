export { InstancedMeshSync, type InstanceData, type InstancedMeshSyncOptions } from "./instancedMeshSync.js";
export { RackSceneSync, type RackSceneSyncOptions, type RackSceneSyncStats } from "./rackSceneSync.js";
export {
  ResourceTracker,
  countReachableResources,
  type ReachableCounts,
  type ResourceCounts,
  type ResourceSnapshot,
  type TrackedKind,
} from "./resourceTracker.js";
export { InstancedSlotAllocator, type SlotAllocation, type SlotAllocatorOptions, type SlotRemoval } from "./slotAllocator.js";
export {
  AnimationClock,
  speedMultiplier,
  type AnimationClockOptions,
  type ClockFrame,
  type ClockSimState,
  type TickFractionSource,
} from "./animationClock.js";
export { tickFractionStoreSource } from "./tickFractionSource.js";
export { PositionTween, blink, clamp01, lerp, lerpAngle, phase, phaseOffsetForId, pingPong, smoothstep, type Vec3 } from "./cosmeticMotion.js";
