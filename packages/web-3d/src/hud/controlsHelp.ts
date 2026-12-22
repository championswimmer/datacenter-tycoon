/** Camera controls shown in the HUD help panel (#92, #93). Single source of truth for the copy. */
export interface ControlHelpEntry {
  input: string;
  action: string;
}

export const DESKTOP_CONTROLS: readonly ControlHelpEntry[] = [
  { input: "Right / middle mouse drag", action: "Pan the camera" },
  { input: "Mouse wheel", action: "Zoom toward the cursor" },
  { input: "Q / E", action: "Rotate the view in 90° steps (district and hall; the world map is always north-up)" },
  { input: "W A S D / arrow keys", action: "Pan the camera" },
  { input: "Left click", action: "Select, or place the rack you are building" },
  { input: "Right click / Esc", action: "Stop building" },
  { input: "B", action: "Jump to the build bar (in a hall)" },
];

export const TOUCH_CONTROLS: readonly ControlHelpEntry[] = [
  { input: "One-finger drag", action: "Pan the camera" },
  { input: "Pinch", action: "Zoom" },
  { input: "Two-finger twist", action: "Rotate the view in 90° steps (district and hall; the world map is always north-up)" },
  { input: "Tap", action: "Select, or place the rack you are building" },
];
