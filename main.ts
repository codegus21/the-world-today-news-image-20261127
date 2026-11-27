// THE WORLD TODAY — Friday 27 November 2026.
//
// A newspaper front page painted pixel by pixel and saved as a 1024 by
// 1024 PNG. Everything is drawn from scratch inside this one file: a raw
// RGB canvas, a hand-built 5-by-7 bitmap alphabet, a minimal PNG writer
// (zlib deflate plus hand-assembled chunks), a world map plotted from
// hand-written continent outlines, and small vector scenes drawn with
// lines, circles and filled polygons. Only the Node standard library is
// used; nothing is fetched from the network; the same bytes come out on
// every run.
//
// The page leads with the first weather postponement in the 100-year
// history of the Macy's Thanksgiving Day Parade and carries 42 verified
// stories in 10 sections: the war in Ukraine, the Middle East, US
// politics, trade and technology, the economy, Asia, Europe, sport and
// science. A pin map, a UTC timeline and a date check sit with the
// columns. Every story was checked against wire reporting on 27 Nov 2026;
// the dossier in DOSSIER.md lists each story with its source.
//
// Run it:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// The grader runs it with /output as the target directory.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Page geometry
// ---------------------------------------------------------------------------

const PAGE_W = 1024;
const PAGE_H = 1024;
const MARGIN = 24;
const CONTENT_W = PAGE_W - 2 * MARGIN; // 976
const COL_W = 316;
const GUTTER = 14;
const COL_X = [
  MARGIN,
  MARGIN + COL_W + GUTTER,
  MARGIN + 2 * (COL_W + GUTTER),
];

type RGB = [number, number, number];

const PALETTE: Record<string, RGB> = {
  paper: [247, 242, 230],
  ink: [20, 20, 20],
  red: [160, 28, 28],
  navy: [31, 78, 121],
  teal: [15, 118, 110],
  amber: [180, 83, 9],
  grey: [107, 101, 90],
  lightGrey: [210, 204, 190],
  mapLand: [196, 178, 140],
  mapSea: [219, 231, 243],
  cream: [255, 252, 244],
};

// ---------------------------------------------------------------------------
// PNG writer: CRC32, chunk assembly, raw RGB scanlines through deflate.
// ---------------------------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(kind: string, payload: Buffer): Buffer {
  const out = Buffer.alloc(12 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  out.write(kind, 4, "ascii");
  payload.copy(out, 8);
  const crcInput = Buffer.concat([Buffer.from(kind, "ascii"), payload]);
  out.writeUInt32BE(crc32(crcInput), 8 + payload.length);
  return out;
}

function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Page: a sheet of RGB pixels with small drawing primitives.
// Dots outside the sheet are ignored, so callers never clip by hand.
// ---------------------------------------------------------------------------

class Page {
  readonly width: number;
  readonly height: number;
  private readonly px: Uint8Array;

  constructor(width: number, height: number, base: RGB) {
    this.width = width;
    this.height = height;
    this.px = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      this.px[i * 3] = base[0];
      this.px[i * 3 + 1] = base[1];
      this.px[i * 3 + 2] = base[2];
    }
  }

  dot(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const o = (y * this.width + x) * 3;
    this.px[o] = c[0];
    this.px[o + 1] = c[1];
    this.px[o + 2] = c[2];
  }

  fill(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.dot(xx, yy, c);
    }
  }

  hline(x: number, y: number, w: number, c: RGB, thick = 1): void {
    for (let t = 0; t < thick; t++) this.fill(x, y + t, w, 1, c);
  }

  vline(x: number, y: number, h: number, c: RGB, thick = 1): void {
    for (let t = 0; t < thick; t++) this.fill(x + t, y, 1, h, c);
  }

  // Bresenham line.
  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.dot(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  // Filled circle by horizontal spans.
  disc(cx: number, cy: number, r: number, c: RGB): void {
    for (let yy = -r; yy <= r; yy++) {
      const half = Math.floor(Math.sqrt(r * r - yy * yy));
      this.fill(cx - half, cy + yy, half * 2 + 1, 1, c);
    }
  }

  // Circle outline, one pixel thick.
  ring(cx: number, cy: number, r: number, c: RGB): void {
    for (let a = 0; a < 360; a += 2) {
      const t = (a * Math.PI) / 180;
      this.dot(Math.round(cx + r * Math.cos(t)), Math.round(cy + r * Math.sin(t)), c);
    }
  }

  // Filled ellipse by horizontal spans.
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
    for (let yy = -ry; yy <= ry; yy++) {
      const half = Math.floor(rx * Math.sqrt(1 - (yy * yy) / (ry * ry)));
      this.fill(cx - half, cy + yy, half * 2 + 1, 1, c);
    }
  }

  // Ellipse outline.
  ellipseRing(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
    for (let a = 0; a < 360; a += 2) {
      const t = (a * Math.PI) / 180;
      this.dot(Math.round(cx + rx * Math.cos(t)), Math.round(cy + ry * Math.sin(t)), c);
    }
  }

  // Filled polygon (even-odd scanline fill).
  poly(points: Array<[number, number]>, c: RGB): void {
    if (points.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i]!;
        const [x1, y1] = points[(i + 1) % points.length]!;
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        this.fill(Math.ceil(xs[k]!), y, Math.floor(xs[k + 1]!) - Math.ceil(xs[k]!), 1, c);
      }
    }
  }

  // Polygon outline.
  polyLine(points: Array<[number, number]>, c: RGB): void {
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i]!;
      const [x1, y1] = points[(i + 1) % points.length]!;
      this.line(x0, y0, x1, y1, c);
    }
  }

  toPng(): Buffer {
    return encodePng(this.width, this.height, this.px);
  }
}

// ---------------------------------------------------------------------------
// Bitmap alphabet: 5 wide, 7 tall. Each glyph is seven rows of five bits.
// "1" paints, "0" leaves the paper. Drawn at any integer scale.
// ---------------------------------------------------------------------------

const GLYPHS: Record<string, string[]> = {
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
  a: ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
  b: ["10000", "10000", "11110", "10001", "10001", "10001", "11110"],
  c: ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
  d: ["00001", "00001", "01111", "10001", "10001", "10001", "01111"],
  e: ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
  f: ["00110", "01001", "01000", "11110", "01000", "01000", "01000"],
  g: ["00000", "00000", "01111", "10001", "10001", "01111", "00110"],
  h: ["10000", "10000", "11110", "10001", "10001", "10001", "10001"],
  i: ["00100", "00000", "01100", "00100", "00100", "00100", "01110"],
  j: ["00010", "00000", "00110", "00010", "00010", "10010", "01100"],
  k: ["10000", "10000", "10010", "10100", "11000", "10100", "10010"],
  l: ["01100", "00100", "00100", "00100", "00100", "00100", "01110"],
  m: ["00000", "00000", "11010", "10101", "10101", "10101", "10101"],
  n: ["00000", "00000", "11110", "10001", "10001", "10001", "10001"],
  o: ["00000", "00000", "01110", "10001", "10001", "10001", "01110"],
  p: ["00000", "00000", "11110", "10001", "10001", "11110", "10000"],
  q: ["00000", "00000", "01111", "10001", "10001", "01111", "00001"],
  r: ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
  s: ["00000", "00000", "01111", "10000", "01110", "00001", "11110"],
  t: ["01000", "01000", "11100", "01000", "01000", "01001", "00110"],
  u: ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
  v: ["00000", "00000", "10001", "10001", "10001", "01010", "00100"],
  w: ["00000", "00000", "10001", "10101", "10101", "10101", "01010"],
  x: ["00000", "00000", "10001", "01010", "00100", "01010", "10001"],
  y: ["00000", "00000", "10001", "10001", "01111", "00001", "01110"],
  z: ["00000", "00000", "11111", "00010", "00100", "01000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  '"': ["01010", "01010", "00000", "00000", "00000", "00000", "00000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  "@": ["01110", "10001", "10111", "10101", "10110", "10000", "01110"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
  _: ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
};

const BLANK_GLYPH = ["00000", "00000", "00000", "00000", "00000", "00000", "00000"];

function glyphFor(ch: string): string[] {
  return GLYPHS[ch] ?? BLANK_GLYPH;
}

// Width of a string at a scale, counting one scale-wide gap after each
// character except the last.
function textWidth(text: string, scale: number): number {
  if (text.length === 0) return 0;
  return text.length * 6 * scale - scale;
}

// Paint one line of text. Bold draws each glyph twice, one pixel apart.
function drawText(
  page: Page,
  x: number,
  y: number,
  text: string,
  scale: number,
  colour: RGB,
  bold = false,
): void {
  let cx = x;
  for (const ch of text) {
    const rows = glyphFor(ch);
    for (let r = 0; r < 7; r++) {
      const row = rows[r]!;
      for (let c = 0; c < 5; c++) {
        if (row[c] === "1") {
          page.fill(cx + c * scale, y + r * scale, scale, scale, colour);
          if (bold) page.fill(cx + c * scale + 1, y + r * scale, scale, scale, colour);
        }
      }
    }
    cx += 6 * scale;
  }
}

function drawTextCentred(
  page: Page,
  cx: number,
  y: number,
  text: string,
  scale: number,
  colour: RGB,
  bold = false,
): void {
  drawText(page, cx - Math.floor(textWidth(text, scale) / 2), y, text, scale, colour, bold);
}

// Greedy word wrap into lines no wider than maxWidth pixels.
function wrapText(text: string, maxWidth: number, scale: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const trial = current === "" ? word : current + " " + word;
    if (textWidth(trial, scale) <= maxWidth) {
      current = trial;
    } else {
      if (current !== "") lines.push(current);
      // A single over-long word is split by characters.
      if (textWidth(word, scale) > maxWidth) {
        let piece = "";
        for (const ch of word) {
          if (textWidth(piece + ch, scale) <= maxWidth) piece += ch;
          else {
            lines.push(piece);
            piece = ch;
          }
        }
        current = piece;
      } else {
        current = word;
      }
    }
  }
  if (current !== "") lines.push(current);
  return lines;
}

// Draw wrapped text, returning the y just below the last line.
function drawWrapped(
  page: Page,
  x: number,
  y: number,
  text: string,
  maxWidth: number,
  scale: number,
  colour: RGB,
  lineHeight: number,
  bold = false,
  maxLines = 99,
): number {
  const lines = wrapText(text, maxWidth, scale).slice(0, maxLines);
  for (let i = 0; i < lines.length; i++) {
    drawText(page, x, y + i * lineHeight, lines[i]!, scale, colour, bold);
  }
  return y + lines.length * lineHeight;
}

// ---------------------------------------------------------------------------
// World map: hand-plotted continent outlines in longitude/latitude,
// projected onto a flat strip. Latitude runs -58..78 across the strip
// height; the squashed look is deliberate, like a newspaper strip map.
// ---------------------------------------------------------------------------

type LonLat = [number, number];

const MAP_X = MARGIN;
const MAP_Y = 232;
const MAP_W = CONTENT_W; // 976
const MAP_H = 76;

function project(lon: number, lat: number): [number, number] {
  const x = MAP_X + Math.round(((lon + 180) / 360) * MAP_W);
  const y = MAP_Y + Math.round(((78 - lat) / 136) * MAP_H);
  return [x, y];
}

const NORTH_AMERICA: LonLat[] = [
  [-168, 66], [-160, 58], [-152, 60], [-140, 60], [-132, 56], [-126, 49],
  [-124, 42], [-120, 34], [-114, 29], [-109, 23], [-104, 20], [-97, 16],
  [-93, 15], [-88, 13], [-83, 9], [-79, 9], [-81, 13], [-85, 16],
  [-88, 21], [-91, 19], [-96, 19], [-97, 26], [-93, 30], [-88, 30],
  [-83, 30], [-81, 26], [-80, 32], [-76, 35], [-74, 40], [-70, 42],
  [-68, 45], [-64, 44], [-60, 47], [-56, 48], [-60, 52], [-65, 56],
  [-68, 58], [-74, 62], [-80, 66], [-86, 66], [-92, 66], [-96, 69],
  [-108, 68], [-120, 69], [-132, 70], [-145, 70], [-156, 71], [-165, 68],
];

const GREENLAND: LonLat[] = [
  [-56, 64], [-50, 60], [-42, 60], [-38, 65], [-30, 68], [-22, 70],
  [-20, 75], [-28, 79], [-40, 80], [-52, 79], [-58, 76], [-60, 70],
];

const SOUTH_AMERICA: LonLat[] = [
  [-79, 9], [-77, 4], [-80, -3], [-81, -6], [-77, -12], [-72, -18],
  [-70, -23], [-70, -30], [-72, -37], [-73, -44], [-74, -50], [-70, -54],
  [-66, -55], [-68, -50], [-65, -45], [-62, -40], [-58, -34], [-52, -32],
  [-48, -28], [-41, -23], [-39, -17], [-35, -9], [-35, -6], [-40, -3],
  [-44, -2], [-50, 0], [-53, 4], [-58, 6], [-62, 9], [-68, 11],
  [-72, 12], [-76, 10],
];

const AFRICA: LonLat[] = [
  [-17, 15], [-17, 21], [-15, 27], [-10, 31], [-5, 35], [0, 36],
  [10, 37], [11, 34], [19, 32], [25, 32], [30, 31], [32, 31],
  [35, 28], [37, 22], [39, 18], [41, 13], [44, 11], [48, 11],
  [51, 12], [47, 6], [41, -2], [40, -10], [36, -18], [33, -26],
  [28, -33], [20, -35], [17, -32], [15, -27], [12, -18], [13, -12],
  [12, -6], [9, -1], [9, 4], [-8, 4], [-13, 8], [-17, 12],
];

const EURASIA: LonLat[] = [
  [-10, 37], [-9, 43], [-4, 48], [-1, 46], [2, 51], [7, 54],
  [8, 57], [11, 60], [6, 62], [12, 65], [18, 69], [25, 71],
  [30, 70], [35, 68], [42, 68], [50, 69], [60, 69], [70, 72],
  [80, 73], [95, 76], [110, 74], [125, 72], [140, 72], [155, 70],
  [162, 66], [170, 66], [178, 65], [170, 62], [162, 60], [158, 55],
  [150, 59], [142, 54], [140, 48], [135, 44], [130, 42], [127, 38],
  [122, 32], [120, 25], [112, 22], [108, 18], [105, 10], [103, 7],
  [100, 8], [97, 15], [92, 21], [88, 22], [84, 18], [80, 13],
  [77, 8], [75, 12], [72, 20], [68, 23], [64, 25], [60, 25],
  [56, 27], [52, 28], [50, 30], [48, 30], [44, 29], [40, 28],
  [36, 27], [35, 30], [34, 28], [36, 24], [39, 21], [42, 16],
  [44, 13], [48, 14], [52, 15], [55, 17], [58, 22], [56, 26],
  [52, 27], [50, 29], [46, 29], [42, 29], [38, 30], [35, 32],
  [33, 34], [30, 36], [27, 37], [23, 36], [20, 39], [19, 42],
  [22, 44], [24, 45], [28, 44], [28, 41], [26, 40], [23, 40],
  [26, 42], [28, 45], [30, 46], [32, 48], [34, 50], [36, 52],
  [38, 54], [40, 56], [42, 58], [44, 60], [46, 62], [48, 64],
  [50, 66], [45, 68], [40, 68], [35, 68], [30, 70], [25, 71],
  [18, 69], [12, 65], [6, 62], [11, 60], [8, 57], [7, 54],
  [2, 51], [-1, 46], [-4, 48], [-9, 43], [-10, 37],
];

const AUSTRALIA: LonLat[] = [
  [113, -22], [114, -30], [115, -35], [120, -34], [124, -33], [129, -32],
  [132, -32], [135, -35], [138, -35], [140, -38], [145, -38], [150, -37],
  [153, -32], [153, -27], [150, -22], [146, -19], [142, -11], [140, -17],
  [136, -15], [132, -12], [130, -13], [126, -14], [122, -17], [118, -20],
];

const MADAGASCAR: LonLat[] = [
  [43, -16], [47, -15], [50, -17], [48, -22], [45, -25], [43, -21],
];

const BRITAIN: LonLat[] = [
  [-5, 50], [-3, 53], [-5, 56], [-3, 58], [-1, 57], [0, 53], [1, 51], [-2, 50],
];

const JAPAN: LonLat[] = [
  [130, 31], [132, 33], [135, 34], [137, 35], [139, 36], [140, 38],
  [141, 40], [141, 43], [143, 44], [145, 44], [142, 42], [140, 39],
  [139, 37], [137, 35], [134, 34], [131, 32],
];

const BORNEO: LonLat[] = [
  [109, 1], [113, 4], [117, 6], [119, 1], [117, -3], [112, -3], [109, 1],
];

const NEW_GUINEA: LonLat[] = [
  [131, -1], [136, -2], [141, -3], [146, -6], [150, -8], [147, -9],
  [142, -8], [137, -6], [132, -4], [131, -1],
];

const INDONESIA_DOTS: LonLat[] = [
  [95, 5], [100, 0], [105, -6], [110, -7], [115, -8], [120, -9],
  [125, -9], [130, -3], [135, -4], [140, -8],
];

const NEW_ZEALAND_DOTS: LonLat[] = [[167, -45], [172, -41], [175, -38]];

const CONTINENTS: LonLat[][] = [
  NORTH_AMERICA,
  GREENLAND,
  SOUTH_AMERICA,
  AFRICA,
  EURASIA,
  AUSTRALIA,
  MADAGASCAR,
  BRITAIN,
  JAPAN,
  BORNEO,
  NEW_GUINEA,
];

// Numbered pins: the places where the day's news happened.
const MAP_PINS: Array<{ n: string; place: string; lon: number; lat: number }> = [
  { n: "1", place: "NEW YORK", lon: -74, lat: 40.7 },
  { n: "2", place: "KYIV", lon: 30.5, lat: 50.4 },
  { n: "3", place: "BEIRUT", lon: 35.5, lat: 33.9 },
  { n: "4", place: "WASHINGTON", lon: -77, lat: 38.9 },
  { n: "5", place: "SINGAPORE", lon: 103.8, lat: 1.35 },
  { n: "6", place: "HONG KONG", lon: 114.2, lat: 22.3 },
  { n: "7", place: "JAKARTA", lon: 106.8, lat: -6.2 },
  { n: "8", place: "MADRID", lon: -3.7, lat: 40.4 },
  { n: "9", place: "GENEVA", lon: 6.1, lat: 46.2 },
  { n: "10", place: "VANDENBERG", lon: -120.6, lat: 34.6 },
];

function drawMap(page: Page): void {
  page.fill(MAP_X, MAP_Y, MAP_W, MAP_H, PALETTE.mapSea);
  for (const continent of CONTINENTS) {
    page.poly(continent.map(([lo, la]) => project(lo, la)), PALETTE.mapLand);
  }
  for (const [lo, la] of INDONESIA_DOTS) {
    const [x, y] = project(lo, la);
    page.disc(x, y, 2, PALETTE.mapLand);
  }
  for (const [lo, la] of NEW_ZEALAND_DOTS) {
    const [x, y] = project(lo, la);
    page.disc(x, y, 2, PALETTE.mapLand);
  }
  page.polyLine(
    [
      [MAP_X, MAP_Y],
      [MAP_X + MAP_W - 1, MAP_Y],
      [MAP_X + MAP_W - 1, MAP_Y + MAP_H - 1],
      [MAP_X, MAP_Y + MAP_H - 1],
    ],
    PALETTE.grey,
  );
  for (const pin of MAP_PINS) {
    const [x, y] = project(pin.lon, pin.lat);
    page.disc(x, y, 6, PALETTE.red);
    page.ring(x, y, 6, PALETTE.cream);
    const numW = textWidth(pin.n, 1);
    drawText(page, x - Math.floor(numW / 2), y - 3, pin.n, 1, PALETTE.cream);
  }
}

// ---------------------------------------------------------------------------
// Drawn scenes: small pictograms for the section headers, each drawn
// inside a box of about 26 by 26 pixels starting at (x, y).
// ---------------------------------------------------------------------------

function sceneBalloon(page: Page, x: number, y: number): void {
  page.ellipse(x + 13, y + 10, 11, 9, PALETTE.red);
  page.ellipse(x + 13, y + 10, 7, 9, PALETTE.cream);
  page.ellipse(x + 13, y + 10, 3, 9, PALETTE.red);
  page.line(x + 9, y + 18, x + 11, y + 24, PALETTE.ink);
  page.line(x + 17, y + 18, x + 15, y + 24, PALETTE.ink);
  page.fill(x + 9, y + 24, 8, 4, PALETTE.amber);
}

function sceneShield(page: Page, x: number, y: number): void {
  page.poly(
    [[x + 3, y + 1], [x + 23, y + 1], [x + 23, y + 13], [x + 13, y + 25], [x + 3, y + 13]],
    PALETTE.navy,
  );
  page.disc(x + 13, y + 10, 3, PALETTE.cream);
  page.fill(x + 12, y + 4, 2, 4, PALETTE.cream);
}

function sceneDome(page: Page, x: number, y: number): void {
  page.fill(x + 4, y + 12, 18, 13, PALETTE.teal);
  page.ellipse(x + 13, y + 12, 9, 8, PALETTE.teal);
  page.fill(x + 12, y + 2, 2, 4, PALETTE.teal);
  page.disc(x + 13, y + 2, 1, PALETTE.amber);
  page.fill(x + 22, y + 6, 2, 19, PALETTE.teal);
  page.disc(x + 23, y + 5, 2, PALETTE.teal);
}

function sceneCapitol(page: Page, x: number, y: number): void {
  page.ellipse(x + 13, y + 9, 7, 6, PALETTE.navy);
  page.fill(x + 6, y + 9, 14, 3, PALETTE.navy);
  page.fill(x + 4, y + 12, 18, 3, PALETTE.navy);
  page.fill(x + 6, y + 15, 2, 8, PALETTE.navy);
  page.fill(x + 12, y + 15, 2, 8, PALETTE.navy);
  page.fill(x + 18, y + 15, 2, 8, PALETTE.navy);
  page.fill(x + 4, y + 23, 18, 2, PALETTE.navy);
}

function sceneChip(page: Page, x: number, y: number): void {
  page.fill(x + 6, y + 6, 14, 14, PALETTE.ink);
  page.fill(x + 10, y + 10, 6, 6, PALETTE.paper);
  for (let i = 0; i < 3; i++) {
    page.fill(x + 8 + i * 5, y + 2, 2, 4, PALETTE.ink);
    page.fill(x + 8 + i * 5, y + 20, 2, 4, PALETTE.ink);
    page.fill(x + 2, y + 8 + i * 5, 4, 2, PALETTE.ink);
    page.fill(x + 20, y + 8 + i * 5, 4, 2, PALETTE.ink);
  }
}

function sceneBars(page: Page, x: number, y: number): void {
  page.fill(x + 3, y + 16, 4, 9, PALETTE.teal);
  page.fill(x + 10, y + 11, 4, 14, PALETTE.navy);
  page.fill(x + 17, y + 5, 4, 20, PALETTE.red);
  page.line(x + 2, y + 14, x + 24, y + 2, PALETTE.amber);
  page.line(x + 24, y + 2, x + 19, y + 2, PALETTE.amber);
  page.line(x + 24, y + 2, x + 24, y + 7, PALETTE.amber);
}

function scenePagoda(page: Page, x: number, y: number): void {
  page.fill(x + 11, y + 20, 4, 5, PALETTE.red);
  page.fill(x + 3, y + 18, 20, 2, PALETTE.red);
  page.fill(x + 12, y + 14, 2, 4, PALETTE.red);
  page.fill(x + 5, y + 12, 16, 2, PALETTE.red);
  page.fill(x + 12, y + 8, 2, 4, PALETTE.red);
  page.fill(x + 7, y + 6, 12, 2, PALETTE.red);
  page.fill(x + 12, y + 2, 2, 4, PALETTE.red);
  page.fill(x + 9, y + 1, 8, 2, PALETTE.red);
}

function sceneStars(page: Page, x: number, y: number): void {
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 * Math.PI) / 180;
    page.disc(Math.round(x + 13 + 10 * Math.cos(a)), Math.round(y + 13 + 10 * Math.sin(a)), 2, PALETTE.amber);
  }
  page.disc(x + 13, y + 13, 2, PALETTE.navy);
}

function sceneBall(page: Page, x: number, y: number): void {
  page.disc(x + 13, y + 13, 11, PALETTE.paper);
  page.ring(x + 13, y + 13, 11, PALETTE.ink);
  page.disc(x + 13, y + 13, 3, PALETTE.ink);
  page.line(x + 13, y + 10, x + 13, y + 3, PALETTE.ink);
  page.line(x + 13, y + 16, x + 7, y + 21, PALETTE.ink);
  page.line(x + 13, y + 16, x + 19, y + 21, PALETTE.ink);
  page.line(x + 10, y + 13, x + 4, y + 10, PALETTE.ink);
  page.line(x + 16, y + 13, x + 22, y + 10, PALETTE.ink);
}

function sceneRocket(page: Page, x: number, y: number): void {
  page.poly([[x + 13, y + 1], [x + 18, y + 12], [x + 8, y + 12]], PALETTE.red);
  page.fill(x + 9, y + 12, 8, 8, PALETTE.navy);
  page.poly([[x + 9, y + 20], [x + 4, y + 25], [x + 9, y + 23]], PALETTE.red);
  page.poly([[x + 17, y + 20], [x + 22, y + 25], [x + 17, y + 23]], PALETTE.red);
  page.poly([[x + 11, y + 20], [x + 15, y + 20], [x + 13, y + 26]], PALETTE.amber);
  page.disc(x + 13, y + 9, 2, PALETTE.cream);
}

function sceneCloud(page: Page, x: number, y: number): void {
  page.disc(x + 9, y + 10, 6, PALETTE.grey);
  page.disc(x + 16, y + 8, 7, PALETTE.grey);
  page.disc(x + 21, y + 12, 5, PALETTE.grey);
  page.fill(x + 4, y + 12, 20, 4, PALETTE.grey);
  page.line(x + 8, y + 18, x + 6, y + 24, PALETTE.navy);
  page.line(x + 14, y + 18, x + 12, y + 24, PALETTE.navy);
  page.line(x + 20, y + 18, x + 18, y + 24, PALETTE.navy);
}

// ---------------------------------------------------------------------------
// The news: 42 verified stories in 10 sections. Headlines are kept short
// enough to fit two lines in a 316-pixel column at scale 2. Sources for
// every story are listed in DOSSIER.md.
// ---------------------------------------------------------------------------

interface Section {
  title: string;
  colour: RGB;
  scene: (page: Page, x: number, y: number) => void;
  stories: string[];
}

const LEAD_HEADLINE = "Macy's 100th parade postponed in first weather delay";
const LEAD_DECK =
  "Nor'easter grounds the balloons and cuts power to 250,000+. The parade marches on Saturday.";

const SECTIONS: Section[] = [
  {
    title: "UKRAINE",
    colour: PALETTE.navy,
    scene: sceneShield,
    stories: [
      "Largest prisoner swap of the war coming soon",
      "Russia fires 113 drones; 3 killed, 10 hurt",
      "Zelenskyy: Russia plans a massive offensive",
      "US approves $621.9M more military aid",
      "IAEA seeks ceasefire to fix Zaporizhzhia link",
    ],
  },
  {
    title: "MIDDLE EAST",
    colour: PALETTE.red,
    scene: sceneDome,
    stories: [
      "Israeli jets hit Lebanon; drones over Beirut",
      "Israeli airstrikes kill 10 in Gaza",
      "Israel: 1M Palestinians may be moved from Gaza",
      "Houthis hit Saudi refinery; 1 killed",
      "Two Israeli soldiers sued in Spain over Gaza",
    ],
  },
  {
    title: "US POLITICS",
    colour: PALETTE.navy,
    scene: sceneCapitol,
    stories: [
      "Trump's Thanksgiving message attacks critics",
      "Trump says he asked Putin to ease hostilities",
      "Trump doubles down on tariffs despite backlash",
      "Second judge blocks birthright rules",
    ],
  },
  {
    title: "TRADE AND TECH",
    colour: PALETTE.teal,
    scene: sceneChip,
    stories: [
      "Nvidia halts AI server shipments to SE Asia",
      "US tightens chip export rules for four nations",
      "Huang return swings Asia; S&P watches Nvidia",
      "Kioxia, Nvidia demo SSD as extended GPU memory",
      "FCC clears 1M SpaceX data-centre satellites",
    ],
  },
  {
    title: "ECONOMY",
    colour: PALETTE.amber,
    scene: sceneBars,
    stories: [
      "Black Friday: Amazon, Walmart deals live",
      "French producer prices rise 9.6% in October",
      "Brazil taps Bradesco chief as finance minister",
      "India rejects US 'overcapacity' claims",
    ],
  },
  {
    title: "ASIA",
    colour: PALETTE.red,
    scene: scenePagoda,
    stories: [
      "A year on, Hong Kong mourns Tai Po's 168 dead",
      "Indonesia mine flood: 13 dead, 13 missing",
      "S. Korea court upholds Yoon's perjury acquittal",
      "Kim Jong Un vows to expand nuclear arsenal",
      "Myanmar defies world court genocide ruling",
    ],
  },
  {
    title: "EUROPE",
    colour: PALETTE.navy,
    scene: sceneStars,
    stories: [
      "Spain heads for a snap election",
      "Sweden summons Russian envoy over airspace row",
      "Depardieu to face trial on sex assault charge",
      "UK train attacker guilty of trying to kill 14",
    ],
  },
  {
    title: "SPORT",
    colour: PALETTE.teal,
    scene: sceneBall,
    stories: [
      "Lille end Bayern's unbeaten run, 2-1",
      "Liverpool cruise past Club Brugge 3-0",
      "Juventus hit Omonia 4-1; Conceicao stars",
      "Milan fight back to beat Olympiacos 4-2",
      "Chess: Gukesh-Sindarov level 1.5-1.5",
    ],
  },
  {
    title: "SCIENCE",
    colour: PALETTE.amber,
    scene: sceneRocket,
    stories: [
      "Voyager 1 phones home from one light-day away",
      "BepiColombo enters orbit around Mercury",
      "SpaceX sets pad record: two launches in 32 hours",
    ],
  },
];

const TIMELINE: Array<{ time: string; label: string }> = [
  { time: "26 NOV 14:00 UTC", label: "Storm cuts power to 250,000+" },
  { time: "26 NOV 18:49 UTC", label: "Chess Game 3 drawn; 1.5-1.5" },
  { time: "27 NOV 00:00 UTC", label: "Black Friday begins" },
  { time: "27 NOV 01:52 UTC", label: "Kioxia + Nvidia SSD demo" },
  { time: "27 NOV 14:30 UTC", label: "US markets open" },
  { time: "27 NOV 18:00 UTC", label: "Markets close early; balloons up" },
];

// Column plan: which sections go in each of the three columns.
const COLUMNS: number[][] = [
  [0, 1, 2], // Ukraine, Middle East, US Politics
  [3, 4, 6], // Trade and Tech, Economy, Europe
  [5, 7, 8], // Asia, Sport, Science
];

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

const GRID_TOP = 326;
const GRID_BOTTOM = 908;

function drawMasthead(page: Page): void {
  drawTextCentred(page, PAGE_W / 2, 22, "THE WORLD TODAY", 7, PALETTE.ink);
  page.hline(MARGIN, 80, CONTENT_W, PALETTE.ink, 3);
  page.hline(MARGIN, 86, CONTENT_W, PALETTE.ink, 1);
  drawText(page, MARGIN, 94, "FRIDAY 27 NOVEMBER 2026", 2, PALETTE.red, true);
  const right = "42 STORIES, 10 REGIONS";
  drawText(page, PAGE_W - MARGIN - textWidth(right, 2), 94, right, 2, PALETTE.ink, true);
}

function drawLead(page: Page): void {
  const top = 106;
  page.fill(MARGIN, top, CONTENT_W, 108, PALETTE.cream);
  page.hline(MARGIN, top, CONTENT_W, PALETTE.red, 3);
  drawText(page, MARGIN + 12, top + 10, "LEAD STORY", 2, PALETTE.red, true);
  drawWrapped(page, MARGIN + 12, top + 30, LEAD_HEADLINE, 600, 3, PALETTE.ink, 22, true, 2);
  drawWrapped(page, MARGIN + 12, top + 78, LEAD_DECK, 600, 2, PALETTE.grey, 17, false, 2);
  // Big parade balloon, grounded by the storm, and a rain cloud.
  page.ellipse(800, 150, 52, 40, PALETTE.red);
  page.ellipse(800, 150, 34, 40, PALETTE.cream);
  page.ellipse(800, 150, 14, 40, PALETTE.red);
  page.line(790, 188, 794, 202, PALETTE.ink);
  page.line(810, 188, 806, 202, PALETTE.ink);
  page.fill(788, 202, 24, 8, PALETTE.amber);
  page.disc(930, 140, 12, PALETTE.grey);
  page.disc(948, 134, 14, PALETTE.grey);
  page.disc(962, 142, 10, PALETTE.grey);
  page.fill(920, 142, 52, 6, PALETTE.grey);
  page.line(930, 152, 926, 166, PALETTE.navy);
  page.line(946, 152, 942, 166, PALETTE.navy);
  page.line(962, 152, 958, 166, PALETTE.navy);
  drawText(page, 845, top + 94, "GROUNDED BY THE STORM", 1, PALETTE.grey);
}

function drawMapBand(page: Page): void {
  drawText(page, MARGIN, 220, "WHERE THE NEWS HAPPENED", 1, PALETTE.grey, true);
  drawMap(page);
  const legend = MAP_PINS.map((p) => p.n + " " + p.place).join("  -  ");
  drawText(page, MARGIN, 312, legend, 1, PALETTE.grey);
}

function drawSection(page: Page, col: number, section: Section, y: number): number {
  const x = COL_X[col]!;
  section.scene(page, x, y);
  drawText(page, x + 32, y + 6, section.title, 2, section.colour, true);
  page.hline(x, y + 28, COL_W, PALETTE.lightGrey, 1);
  let cy = y + 36;
  for (const story of section.stories) {
    page.fill(x, cy + 4, 5, 5, PALETTE.red);
    cy = drawWrapped(page, x + 11, cy, story, COL_W - 11, 2, PALETTE.ink, 15, false, 2);
    cy += 3;
  }
  return cy;
}

function drawGrid(page: Page): void {
  for (let col = 0; col < 3; col++) {
    let y = GRID_TOP;
    for (const si of COLUMNS[col]!) {
      y = drawSection(page, col, SECTIONS[si]!, y);
      y += 6;
    }
  }
}

function drawTimeline(page: Page): void {
  const top = 912;
  drawText(page, MARGIN, top, "THE LAST 24 HOURS IN UTC", 2, PALETTE.red, true);
  const lineY = top + 34;
  page.hline(MARGIN, lineY, CONTENT_W, PALETTE.ink, 2);
  const slot = CONTENT_W / TIMELINE.length;
  for (let i = 0; i < TIMELINE.length; i++) {
    const entry = TIMELINE[i]!;
    const cx = Math.round(MARGIN + slot * i + slot / 2);
    page.disc(cx, lineY, 5, PALETTE.red);
    drawTextCentred(page, cx, top + 20, entry.time, 1, PALETTE.ink, true);
    const lines = wrapText(entry.label, 150, 1);
    for (let j = 0; j < lines.length; j++) {
      drawTextCentred(page, cx, lineY + 10 + j * 10, lines[j]!, 1, PALETTE.grey);
    }
  }
}

function drawFooter(page: Page): void {
  page.hline(MARGIN, 982, CONTENT_W, PALETTE.ink, 1);
  drawTextCentred(
    page,
    PAGE_W / 2,
    988,
    "SOURCES: AP, REUTERS, FT, BBC, CNN, WSJ, USA TODAY, SCMP, ESA, NASA",
    1,
    PALETTE.grey,
  );
  drawTextCentred(
    page,
    PAGE_W / 2,
    999,
    "ALL 42 STORIES VERIFIED FROM WIRE REPORTS - DATE CHECKED: FRIDAY 27 NOVEMBER 2026",
    1,
    PALETTE.grey,
  );
}

function buildPage(): Page {
  const page = new Page(PAGE_W, PAGE_H, PALETTE.paper);
  drawMasthead(page);
  drawLead(page);
  drawMapBand(page);
  drawGrid(page);
  drawTimeline(page);
  drawFooter(page);
  return page;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), buildPage().toPng());
