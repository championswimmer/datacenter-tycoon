/**
 * Procedural geometry and material library (#103). Pure builders returning three.js geometries / small groups, all using
 * the shared palette materials. See `packages/web-3d/AGENTS.md` ("Adding a procedural prop").
 */
export * from "./dimensions";
export * from "./rackFormFactor";
export * from "./palette";
export * from "./materials";
export * from "./rack";
export * from "./solar";
export * from "./cooling";
export * from "./power";
export * from "./powerLines";
export * from "./roads";
export * from "./hallEquipment";
export * from "./coolantPipes";
export * from "./signText";
export * from "./shellModules";
export * from "./shells";
export * from "./attachments";
export * from "./trees";
export * from "./cityBuildings";
export * from "./infrastructureLots";
export * from "./vehicles";
export * from "./workers";
export * from "./gallery";
export { bakeGroup, box, countVertices, instancesFrom, mergeParts } from "./geo";
