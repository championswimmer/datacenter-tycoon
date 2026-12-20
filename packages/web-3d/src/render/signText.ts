/**
 * Sign text from geometry (no textures): a 5×7 pixel font turned into merged quads (horizontal runs), palette-coloured.
 * Keeps signs ("CLOUD FACILITY", "GARAGE", "POWER PLANT") on the shared material and fully deterministic.
 */
import type { BufferGeometry } from "three";
import { mergeParts, part, box } from "./geo";
import { PlaneGeometry } from "three";
import type { SwatchName } from "./palette";

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

const GLYPH_W = 5;
const GLYPH_H = 7;
const SPACING = 1;

/** Width in world units of `text` at the given pixel size. */
export function textWidth(text: string, pixel: number): number {
  const n = [...text].length;
  return n === 0 ? 0 : (n * GLYPH_W + (n - 1) * SPACING) * pixel;
}

export function textHeight(pixel: number): number {
  return GLYPH_H * pixel;
}

/** Text as flat front-facing (+Z) quads, centred on x = 0, vertically centred on y = 0, lying in the z = 0 plane. */
export function buildTextGeometry(text: string, pixel: number, swatch: SwatchName): BufferGeometry {
  const chars = [...text.toUpperCase()];
  const total = textWidth(text, pixel);
  const quads: BufferGeometry[] = [];
  chars.forEach((ch, ci) => {
    const glyph = GLYPHS[ch] ?? GLYPHS[" "]!;
    const ox = -total / 2 + ci * (GLYPH_W + SPACING) * pixel;
    glyph.forEach((row, ri) => {
      let c = 0;
      while (c < GLYPH_W) {
        if (row[c] !== "1") {
          c += 1;
          continue;
        }
        let end = c;
        while (end + 1 < GLYPH_W && row[end + 1] === "1") end += 1;
        const w = (end - c + 1) * pixel;
        quads.push(part(new PlaneGeometry(w, pixel), swatch, { x: ox + c * pixel + w / 2, y: (GLYPH_H / 2 - ri - 0.5) * pixel }));
        c = end + 1;
      }
    });
  });
  return mergeParts(quads);
}

export interface SignOptions {
  text: string;
  pixel?: number;
  board?: SwatchName;
  ink?: SwatchName;
}

/** Signboard (backing box + text), front facing +Z, base at y = 0, centred on x = 0. Returns one merged geometry. */
export function buildSignGeometry({ text, pixel = 0.12, board = "sign", ink = "signText" }: SignOptions): BufferGeometry {
  const w = textWidth(text, pixel) + pixel * 4;
  const h = textHeight(pixel) + pixel * 3;
  const textGeo = buildTextGeometry(text, pixel, ink);
  textGeo.translate(0, h / 2, 0.06 + 0.005);
  return mergeParts([box(w, h, 0.12, board), box(w + pixel, pixel * 0.8, 0.14, "woodDark", { y: -pixel * 0.4 }), textGeo]);
}
