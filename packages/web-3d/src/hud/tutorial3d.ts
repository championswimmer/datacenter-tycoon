/**
 * Tutorial for the 3D client (#147): the shared `TutorialModal` with steps that point at 3D affordances — camera, world
 * map, district, hall and the HUD — and walk a new player through their first contract. It replaces the standalone
 * "Controls" disclosure: the camera cheat-sheet is step 1 (and `controlsHelp.ts` stays the single source of its copy).
 * Steps about the rules themselves (rack kinds, the money loop) are reused from the 2D tutorial so the two never disagree.
 */
import { TUTORIAL_STEPS, type TutorialStep } from "@datacenter-tycoon/web/ui/help/tutorialContent";
import { DESKTOP_CONTROLS, TOUCH_CONTROLS, type ControlHelpEntry } from "./controlsHelp.js";

const bullets = (entries: readonly ControlHelpEntry[]): string => entries.map((entry) => `• ${entry.input} — ${entry.action}`).join("\n");

function shared(id: string): TutorialStep {
  const step = TUTORIAL_STEPS.find((entry) => entry.id === id);
  if (!step) throw new Error(`2D tutorial step "${id}" disappeared`);
  return step;
}

export const TUTORIAL_3D_STEPS: readonly TutorialStep[] = [
  {
    id: "camera",
    title: "Moving around",
    illustration: "racks",
    body: `The game is a little isometric world you can look at from any side.\n\nMouse and keyboard\n${bullets(DESKTOP_CONTROLS)}\n\nTouch\n${bullets(TOUCH_CONTROLS)}\n\nThe bar at the top shows your cash, income and the date, and holds the speed controls (⏸ ▶ ▶▶ ▶▶▶). A new game starts paused, so look around and build at your own pace; press ▶ when you are ready for time to start. Use the buttons on the left to open Datacenters, Contracts, Finances and the event Log at any time.`,
  },
  {
    id: "world",
    title: "The world map",
    illustration: "resources",
    body: `You start on the world map. Every region has its own power price, wages and limited power and staff.\n\n• Click (or tap) a region marker to open its city district.\n• "← World" in the corner brings you back here from anywhere.\n\nCheap power is tempting, but remember latency-hungry contracts care where your racks are.`,
  },
  {
    id: "district",
    title: "Build your first datacenter",
    illustration: "money",
    body: `A district shows the datacenters you own as campuses next to the glowing BUILD HERE lot.\n\n• Click the BUILD HERE lot, or press "+ Build datacenter here", to choose a size you can afford.\n• Click any campus to walk into its hall.\n• Power lines and fibre show how your sites are connected.`,
  },
  {
    id: "hall",
    title: "Fill the hall with racks",
    illustration: "racks",
    body: `The hall is the inside of one datacenter: the floor is your grid of rack slots.\n\n• Pick a rack from the build bar at the bottom. Hover an icon to see its specs; a locked one says why it cannot be built (power, cooling, bandwidth or cash).\n• Click (or tap) empty slots to place it, as many as you like: a ghost rack shows where it goes, green when it fits.\n• Press Esc, right-click or click the icon again to stop. Then click a placed rack to inspect, move or decommission it.\n• The overlay buttons colour the floor by power, heat, network or health.`,
  },
  {
    id: "first-contract",
    title: "Accept your first contract",
    illustration: "contract",
    body: `Racks only earn money when a contract uses their capacity.\n\n1. Open 📋 Contracts from the left-hand buttons.\n2. Pick an offer in the Market whose vCPU, RAM, storage and GPU needs fit your racks, and accept it.\n3. Press ▶ to start the clock if the game is still paused (new games start paused). Each month the contract pays revenue; if you cannot keep up it is breached and you pay a penalty.\n\nNot enough capacity? Go back to the hall and install more racks first.`,
  },
  shared("racks"),
  shared("money"),
  {
    id: "upkeep",
    title: "Upkeep and growth",
    illustration: "maintenance",
    body: `Racks age and fail. A flashing beacon and a technician show a rack that is being repaired.\n\n• ⚡ Resources (in a hall) holds maintenance staffing, upgrades and the datacenter's power, cooling and network.\n• Select a rack and choose "Move…" or "Move on map" to send it to another datacenter, or "Decommission" to free its slot.\n• 💹 Finances shows cash history and monthly profit.\n\nYou can reopen this guide with the ? button at any time.`,
  },
];
