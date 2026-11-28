// The World in One Day — Friday, 27 November 2026.
// A one-page newspaper front page summing up the verified world news of
// Friday 27 November 2026, drawn as a single 1024x1024 PNG.
//
// Node 22, standard library only, no network, fully deterministic:
// the same bytes come out on every run. The PNG is encoded by hand
// (raw RGB scanlines -> zlib deflate -> IHDR/IDAT/IEND with CRC32).
//
// Run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Without MAKEFUN_OUTPUT_DIR it writes /output/entry.png.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const W = 1024;
const H = 1024;

type RGB = [number, number, number];

const PAPER: RGB = [248, 244, 233];
const INK: RGB = [26, 24, 20];
const RED: RGB = [176, 32, 40];
const NAVY: RGB = [30, 58, 96];
const TEAL: RGB = [16, 96, 80];
const GOLD: RGB = [206, 166, 42];
const ORANGE: RGB = [214, 102, 26];
const GREY: RGB = [126, 122, 112];
const PALE: RGB = [236, 230, 214];
const BODY: RGB = [64, 60, 52];
const SKY: RGB = [38, 84, 128];
const GREEN: RGB = [46, 110, 58];
const DARK: RGB = [16, 22, 32];
const SAND: RGB = [232, 222, 196];
const SEA: RGB = [24, 72, 110];

// The framebuffer: three bytes per pixel, row by row.
const buf = new Uint8Array(W * H * 3);

function dot(x: number, y: number, c: RGB): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}

function fill(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(W, x + w);
  const y1 = Math.min(H, y + h);
  for (let yy = y0; yy < y1; yy++) {
    let i = (yy * W + x0) * 3;
    for (let xx = x0; xx < x1; xx++) {
      buf[i] = c[0];
      buf[i + 1] = c[1];
      buf[i + 2] = c[2];
      i += 3;
    }
  }
}

// A rectangular border of thickness t.
function edge(x: number, y: number, w: number, h: number, t: number, c: RGB): void {
  fill(x, y, w, t, c);
  fill(x, y + h - t, w, t, c);
  fill(x, y, t, h, c);
  fill(x + w - t, y, t, h, c);
}

// A horizontal rule.
function rule(x: number, y: number, w: number, t: number, c: RGB): void {
  fill(x, y, w, t, c);
}

// Bresenham line.
function line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    dot(x, y, c);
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

function bold(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
  const r = Math.floor(t / 2);
  for (let a = -r; a <= r; a++) {
    for (let b = -r; b <= r; b++) line(x0 + a, y0 + b, x1 + a, y1 + b, c);
  }
}

function poly(pts: Array<[number, number]>, c: RGB): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], c);
  }
}

function spot(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = -r; y <= r; y++) {
    const half = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)));
    for (let x = -half; x <= half; x++) dot(cx + x, cy + y, c);
  }
}

function halo(cx: number, cy: number, r: number, t: number, c: RGB): void {
  const steps = Math.max(24, Math.floor(2 * Math.PI * r));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    spot(Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a)), Math.max(1, Math.floor(t / 2)), c);
  }
}

function wedge(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, c: RGB): void {
  const minX = Math.max(0, Math.min(ax, bx, cx));
  const maxX = Math.min(W - 1, Math.max(ax, bx, cx));
  const minY = Math.max(0, Math.min(ay, by, cy));
  const maxY = Math.min(H - 1, Math.max(ay, by, cy));
  const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (d === 0) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const s = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / d;
      const t = ((cx - ax) * (y - ay) - (cy - ay) * (x - ax)) / -d;
      if (s >= 0 && t >= 0 && s + t <= 1) dot(x, y, c);
    }
  }
}

// ---------------------------------------------------------------------------
// PNG encoder. Deterministic: fixed deflate level, no timestamps anywhere.
// ---------------------------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let v = n;
    for (let k = 0; k < 8; k++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
    table[n] = v >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let v = 0xffffffff;
  for (let i = 0; i < data.length; i++) v = CRC_TABLE[(v ^ data[i]) & 0xff] ^ (v >>> 8);
  return (v ^ 0xffffffff) >>> 0;
}

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
  out.set(data, 8);
  const crcIn = new Uint8Array(4 + data.length);
  crcIn.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(crcIn));
  return out;
}

function encodePng(): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(buf.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, W);
  v.setUint32(4, H);
  ihdr[8] = 8; // 8 bits per channel
  ihdr[9] = 2; // colour type 2 = RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(idat)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font. Each glyph is 7 rows; each row is a 5-bit number,
// bit 4 is the leftmost pixel. Capitals, digits and punctuation only.
// ---------------------------------------------------------------------------

const GLYPHS: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ',': [0x00, 0x00, 0x00, 0x00, 0x0c, 0x04, 0x08],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  ';': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x04, 0x08],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04],
  '-': [0x00, 0x00, 0x00, 0x0e, 0x00, 0x00, 0x00],
  "'": [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  '"': [0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '%': [0x19, 0x1a, 0x02, 0x04, 0x08, 0x13, 0x13],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  $: [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
};

function drawGlyph(x: number, y: number, ch: string, s: number, c: RGB): void {
  const g = GLYPHS[ch] ?? GLYPHS['?'];
  for (let r = 0; r < 7; r++) {
    const bits = g[r];
    for (let col = 0; col < 5; col++) {
      if ((bits >> (4 - col)) & 1) fill(x + col * s, y + r * s, s, s, c);
    }
  }
}

function charStep(s: number): number {
  return 6 * s;
}

function textWidth(t: string, s: number): number {
  return t.length * charStep(s) - s;
}

function drawText(x: number, y: number, t: string, s: number, c: RGB): void {
  for (let i = 0; i < t.length; i++) drawGlyph(x + i * charStep(s), y, t[i], s, c);
}

function drawTextCentred(cx: number, y: number, t: string, s: number, c: RGB): void {
  drawText(cx - Math.floor(textWidth(t, s) / 2), y, t, s, c);
}

function wrapText(t: string, maxChars: number): string[] {
  const words = t.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur === '') cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

function drawWrapped(x: number, y: number, t: string, s: number, maxChars: number, lh: number, c: RGB): number {
  const lines = wrapText(t, maxChars);
  for (let i = 0; i < lines.length; i++) drawText(x, y + i * lh, lines[i], s, c);
  return lines.length;
}

// ---------------------------------------------------------------------------
// Illustrations — one flat vector scene per story, drawn in (x, y, w, h).
// All positions are fractions of the box so one scene fits every panel.
// ---------------------------------------------------------------------------

// LEAD A — Ukraine drones hit Russian oil: night sky, drones, refinery ablaze.
function illoDrones(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, DARK);
  spot(Math.round(x + w * 0.82), Math.round(y + h * 0.2), Math.round(h * 0.14), SAND);
  // Three drones: small bodies, rotor lines, red lights.
  const drones: Array<[number, number]> = [
    [0.16, 0.22],
    [0.44, 0.12],
    [0.66, 0.3],
  ];
  for (const [fx, fy] of drones) {
    const dx = Math.round(x + w * fx);
    const dy = Math.round(y + h * fy);
    fill(dx - 9, dy - 2, 18, 5, INK);
    fill(dx - 2, dy + 3, 4, 7, INK);
    rule(dx - 14, dy - 6, 12, 2, SAND);
    rule(dx + 2, dy - 6, 12, 2, SAND);
    dot(dx, dy + 10, RED);
  }
  // Refinery: two towers, tanks, flames.
  const gy = Math.round(y + h * 0.98);
  fill(Math.round(x + w * 0.06), Math.round(y + h * 0.55), Math.round(w * 0.16), Math.round(h * 0.43), INK);
  fill(Math.round(x + w * 0.26), Math.round(y + h * 0.42), Math.round(w * 0.05), Math.round(h * 0.56), INK);
  fill(Math.round(x + w * 0.36), Math.round(y + h * 0.62), Math.round(w * 0.2), Math.round(h * 0.36), INK);
  fill(Math.round(x + w * 0.6), Math.round(y + h * 0.66), Math.round(w * 0.24), Math.round(h * 0.32), INK);
  wedge(Math.round(x + w * 0.1), gy, Math.round(x + w * 0.18), gy, Math.round(x + w * 0.14), Math.round(y + h * 0.34), ORANGE);
  wedge(Math.round(x + w * 0.27), gy, Math.round(x + w * 0.31), gy, Math.round(x + w * 0.29), Math.round(y + h * 0.3), GOLD);
  wedge(Math.round(x + w * 0.44), gy, Math.round(x + w * 0.52), gy, Math.round(x + w * 0.48), Math.round(y + h * 0.44), ORANGE);
  spot(Math.round(x + w * 0.28), Math.round(y + h * 0.16), Math.round(h * 0.07), GREY);
  spot(Math.round(x + w * 0.34), Math.round(y + h * 0.1), Math.round(h * 0.05), SAND);
  fill(Math.round(x + w * 0.62), Math.round(y + h * 0.72), Math.round(w * 0.05), Math.round(h * 0.12), GOLD);
  fill(Math.round(x + w * 0.72), Math.round(y + h * 0.72), Math.round(w * 0.05), Math.round(h * 0.12), GOLD);
}

// LEAD B — France slips into recession: Eiffel Tower, falling arrow, coins.
function illoRecession(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, PALE);
  // Eiffel Tower as a lattice: two legs, cross braces, spire.
  const bx = Math.round(x + w * 0.3);
  const by = Math.round(y + h * 0.92);
  const tx = Math.round(x + w * 0.3);
  const ty = Math.round(y + h * 0.08);
  bold(bx - 34, by, tx, ty, 4, INK);
  bold(bx + 34, by, tx, ty, 4, INK);
  bold(bx - 22, Math.round(y + h * 0.62), bx + 22, Math.round(y + h * 0.62), 3, INK);
  bold(bx - 12, Math.round(y + h * 0.38), bx + 12, Math.round(y + h * 0.38), 3, INK);
  // Spire above the apex.
  bold(tx, ty, tx, Math.round(y + h * 0.02), 3, INK);
  rule(bx - 42, by - 4, 84, 5, INK);
  // Falling arrow: down and to the right.
  bold(Math.round(x + w * 0.52), Math.round(y + h * 0.18), Math.round(x + w * 0.9), Math.round(y + h * 0.78), 5, RED);
  wedge(Math.round(x + w * 0.9), Math.round(y + h * 0.78), Math.round(x + w * 0.8), Math.round(y + h * 0.72), Math.round(x + w * 0.92), Math.round(y + h * 0.66), RED);
  // Coins.
  spot(Math.round(x + w * 0.58), Math.round(y + h * 0.82), Math.round(h * 0.1), GOLD);
  spot(Math.round(x + w * 0.72), Math.round(y + h * 0.86), Math.round(h * 0.08), GOLD);
  spot(Math.round(x + w * 0.86), Math.round(y + h * 0.9), Math.round(h * 0.07), GOLD);
}

// MID A — EU budget deadlock: ring of stars, a document stamped with a red X.
function illoBudget(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, NAVY);
  const cx = Math.round(x + w * 0.5);
  const cy = Math.round(y + h * 0.5);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * Math.PI - Math.PI / 2;
    spot(Math.round(cx + w * 0.36 * Math.cos(a)), Math.round(cy + h * 0.36 * Math.sin(a)), 3, GOLD);
  }
  // Document in the middle.
  const dw = Math.round(w * 0.34);
  const dh = Math.round(h * 0.56);
  const dx = cx - Math.floor(dw / 2);
  const dy = cy - Math.floor(dh / 2);
  fill(dx, dy, dw, dh, PAPER);
  edge(dx, dy, dw, dh, 2, INK);
  rule(dx + 6, dy + 8, dw - 12, 2, BODY);
  rule(dx + 6, dy + 14, dw - 12, 2, BODY);
  rule(dx + 6, dy + 20, Math.round((dw - 12) * 0.6), 2, BODY);
  // Red X across it.
  bold(dx + 3, dy + 3, dx + dw - 3, dy + dh - 3, 4, RED);
  bold(dx + dw - 3, dy + 3, dx + 3, dy + dh - 3, 4, RED);
}

// MID B — Spain votes Sunday: flag bands, ballot box, paper slip.
function illoVote(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, RED);
  fill(x, Math.round(y + h * 0.25), w, Math.round(h * 0.5), GOLD);
  fill(x, Math.round(y + h * 0.75), w, Math.round(h * 0.25), RED);
  // Ballot box.
  const bx = Math.round(x + w * 0.32);
  const by = Math.round(y + h * 0.3);
  const bw = Math.round(w * 0.36);
  const bh = Math.round(h * 0.58);
  fill(bx, by, bw, bh, NAVY);
  edge(bx, by, bw, bh, 2, INK);
  fill(bx + Math.floor(bw * 0.2), by + 4, Math.floor(bw * 0.6), 4, PAPER);
  // Paper slip going in.
  const px = bx + Math.floor(bw * 0.28);
  const py = by - Math.round(h * 0.18);
  fill(px, py, Math.round(w * 0.16), Math.round(h * 0.2), PAPER);
  edge(px, py, Math.round(w * 0.16), Math.round(h * 0.2), 2, INK);
  drawText(px + 4, py + 3, '29', 1, RED);
  // Check mark on the box.
  bold(bx + 8, by + Math.round(bh * 0.55), bx + 16, by + Math.round(bh * 0.72), 3, GOLD);
  bold(bx + 16, by + Math.round(bh * 0.72), bx + 34, by + Math.round(bh * 0.3), 3, GOLD);
}

// MID C — US Air Force cloud hacked: cloud, lightning, server rack, padlock.
function illoCloud(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, SKY);
  // Server rack on the left.
  const rx = Math.round(x + w * 0.08);
  const ry = Math.round(y + h * 0.3);
  fill(rx, ry, Math.round(w * 0.2), Math.round(h * 0.55), INK);
  for (let i = 0; i < 3; i++) {
    spot(rx + 8, ry + 10 + i * 14, 2, GREEN);
    rule(rx + 16, ry + 8 + i * 14, Math.round(w * 0.12), 2, GREY);
  }
  // Cloud: overlapping discs.
  const ccx = Math.round(x + w * 0.58);
  const ccy = Math.round(y + h * 0.42);
  spot(ccx - 26, ccy, 16, PAPER);
  spot(ccx, ccy - 10, 20, PAPER);
  spot(ccx + 26, ccy, 16, PAPER);
  fill(ccx - 42, ccy, 84, 16, PAPER);
  // Lightning bolt through the cloud.
  poly(
    [
      [ccx + 6, ccy - 4],
      [ccx - 6, ccy + 22],
      [ccx + 2, ccy + 22],
      [ccx - 8, ccy + 46],
      [ccx + 12, ccy + 16],
      [ccx + 4, ccy + 16],
    ],
    GOLD,
  );
  // Padlock, bottom right.
  const lx = Math.round(x + w * 0.78);
  const ly = Math.round(y + h * 0.62);
  halo(lx, ly, 9, 3, RED);
  fill(lx - 11, ly, 22, 16, RED);
  dot(lx, ly + 8, INK);
}

// LOW A — Kim vows nuclear buildup: missile, smoke, mountains, red star.
function illoMissile(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, DARK);
  // Mountains.
  wedge(Math.round(x + w * 0.02), Math.round(y + h * 0.95), Math.round(x + w * 0.3), Math.round(y + h * 0.95), Math.round(x + w * 0.16), Math.round(y + h * 0.55), [52, 60, 72]);
  wedge(Math.round(x + w * 0.24), Math.round(y + h * 0.95), Math.round(x + w * 0.56), Math.round(y + h * 0.95), Math.round(x + w * 0.4), Math.round(y + h * 0.62), [52, 60, 72]);
  // Missile, centre right.
  const mx = Math.round(x + w * 0.68);
  fill(mx - 5, Math.round(y + h * 0.18), 10, Math.round(h * 0.5), PAPER);
  wedge(mx - 5, Math.round(y + h * 0.18), mx + 5, Math.round(y + h * 0.18), mx, Math.round(y + h * 0.04), RED);
  wedge(mx - 12, Math.round(y + h * 0.68), mx - 5, Math.round(y + h * 0.68), mx - 8, Math.round(y + h * 0.56), RED);
  wedge(mx + 5, Math.round(y + h * 0.68), mx + 12, Math.round(y + h * 0.68), mx + 8, Math.round(y + h * 0.56), RED);
  // Exhaust smoke.
  spot(mx - 8, Math.round(y + h * 0.78), 6, GREY);
  spot(mx + 6, Math.round(y + h * 0.84), 8, GREY);
  spot(mx - 2, Math.round(y + h * 0.92), 6, SAND);
  // Red star, top left.
  const sx = Math.round(x + w * 0.14);
  const sy = Math.round(y + h * 0.2);
  wedge(sx, sy - 10, sx + 4, sy + 3, sx - 4, sy + 3, RED);
  wedge(sx, sy + 8, sx + 4, sy - 3, sx - 4, sy - 3, RED);
}

// LOW B — Gaza: dusk skyline, smoke plume, crescent moon.
function illoGaza(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, [214, 138, 62]);
  spot(Math.round(x + w * 0.84), Math.round(y + h * 0.22), Math.round(h * 0.12), SAND);
  spot(Math.round(x + w * 0.87), Math.round(y + h * 0.2), Math.round(h * 0.1), [214, 138, 62]);
  // Building silhouettes.
  const base = Math.round(y + h * 0.95);
  fill(Math.round(x + w * 0.04), Math.round(y + h * 0.45), Math.round(w * 0.16), Math.round(h * 0.5), INK);
  fill(Math.round(x + w * 0.24), Math.round(y + h * 0.3), Math.round(w * 0.14), Math.round(h * 0.65), INK);
  fill(Math.round(x + w * 0.42), Math.round(y + h * 0.52), Math.round(w * 0.18), Math.round(h * 0.43), INK);
  fill(Math.round(x + w * 0.64), Math.round(y + h * 0.38), Math.round(w * 0.14), Math.round(h * 0.57), INK);
  fill(Math.round(x + w * 0.82), Math.round(y + h * 0.55), Math.round(w * 0.14), Math.round(h * 0.4), INK);
  // Windows lit.
  fill(Math.round(x + w * 0.27), Math.round(y + h * 0.38), 5, 5, GOLD);
  fill(Math.round(x + w * 0.47), Math.round(y + h * 0.6), 5, 5, GOLD);
  fill(Math.round(x + w * 0.67), Math.round(y + h * 0.46), 5, 5, GOLD);
  // Smoke plume rising from the middle building.
  spot(Math.round(x + w * 0.31), Math.round(y + h * 0.2), 7, GREY);
  spot(Math.round(x + w * 0.35), Math.round(y + h * 0.12), 5, SAND);
  spot(Math.round(x + w * 0.28), Math.round(y + h * 0.1), 4, GREY);
  // Ground line under the skyline.
  fill(x, base, w, 3, INK);
}

// LOW C — Indonesia mine flood: hill, mine mouth, rising water, helmet.
function illoMine(x: number, y: number, w: number, h: number): void {
  fill(x, y, w, h, GREEN);
  // Hill.
  wedge(Math.round(x + w * 0.02), Math.round(y + h * 0.95), Math.round(x + w * 0.62), Math.round(y + h * 0.95), Math.round(x + w * 0.3), Math.round(y + h * 0.12), [34, 84, 46]);
  // Mine mouth: dark arch.
  const mx = Math.round(x + w * 0.3);
  const my = Math.round(y + h * 0.95);
  fill(mx - 18, my - 26, 36, 26, INK);
  spot(mx, my - 26, 18, INK);
  fill(mx - 18, my - 26, 36, 4, INK);
  // Timber props.
  rule(mx - 26, my - 30, 4, 30, [139, 90, 43]);
  rule(mx + 22, my - 30, 4, 30, [139, 90, 43]);
  // Rising water at the bottom.
  fill(x, Math.round(y + h * 0.78), w, Math.round(h * 0.22), SEA);
  poly(
    [
      [Math.round(x + w * 0.02), Math.round(y + h * 0.84)],
      [Math.round(x + w * 0.2), Math.round(y + h * 0.8)],
      [Math.round(x + w * 0.4), Math.round(y + h * 0.85)],
      [Math.round(x + w * 0.62), Math.round(y + h * 0.8)],
      [Math.round(x + w * 0.82), Math.round(y + h * 0.85)],
      [Math.round(x + w * 0.98), Math.round(y + h * 0.81)],
    ],
    SAND,
  );
  // Rescue helmet on the right bank.
  const hx = Math.round(x + w * 0.78);
  const hy = Math.round(y + h * 0.72);
  spot(hx, hy, 12, GOLD);
  fill(hx - 16, hy - 2, 32, 4, GOLD);
  // Light beam from a lamp.
  wedge(hx - 4, hy - 2, hx + 4, hy - 2, hx + 22, Math.round(y + h * 0.4), [240, 220, 140]);
}

// ---------------------------------------------------------------------------
// Story panel: kicker + illustration + headline + deck.
// ---------------------------------------------------------------------------

type Story = {
  kicker: string;
  headline: string;
  deck: string;
  draw: (x: number, y: number, w: number, h: number) => void;
};

function drawPanel(s: Story, x: number, y: number, w: number, h: number, lead: boolean, illoH: number, hh: number, lh: number): void {
  edge(x, y, w, h, 2, INK);
  const pad = 12;
  const ix = x + pad;
  const iw = w - pad * 2;
  drawText(ix, y + 9, s.kicker, 2, RED);
  const iy = y + 29;
  s.draw(ix, iy, iw, illoH);
  edge(ix, iy, iw, illoH, 2, INK);
  const hs = lead ? 4 : 3;
  const hy = iy + illoH + 11;
  const lines = wrapText(s.headline, Math.floor(iw / charStep(hs)));
  for (let i = 0; i < lines.length; i++) drawText(ix, hy + i * hh, lines[i], hs, INK);
  const dy = hy + lines.length * hh + 7;
  drawWrapped(ix, dy, s.deck, 2, Math.floor(iw / charStep(2)), lh, BODY);
}

// ---------------------------------------------------------------------------
// The stories — every one first reported on Friday 27 November 2026.
// ---------------------------------------------------------------------------

const LEAD_A: Story = {
  kicker: 'CONFLICT - UKRAINE',
  headline: 'UKRAINE DRONES HIT RUSSIAN OIL',
  deck: 'OVERNIGHT STRIKES HIT A PIPELINE HUB, A REFINERY AND A POWER PLANT. REFINING CAPACITY AT ITS LOWEST IN 20 YEARS.',
  draw: illoDrones,
};

const LEAD_B: Story = {
  kicker: 'ECONOMY - FRANCE',
  headline: 'FRANCE SLIPS INTO RECESSION',
  deck: 'THIRD-QUARTER GDP FELL 0.2% ON REVISED DATA, AFTER A 0.1% FALL BEFORE. INSEE SAYS FRANCE IS IN TECHNICAL RECESSION.',
  draw: illoRecession,
};

const MID_A: Story = {
  kicker: 'POLITICS - EUROPE',
  headline: 'EU BUDGET TALKS FAIL',
  deck: 'LEADERS LEAVE WITHOUT A DEAL. DECISION MOVES TO DECEMBER. MACRON CALLS $223 BILLION IN CUTS A STRATEGIC MISTAKE.',
  draw: illoBudget,
};

const MID_B: Story = {
  kicker: 'POLITICS - SPAIN',
  headline: 'SPAIN VOTES SUNDAY',
  deck: 'A SNAP ELECTION ON 29 NOVEMBER. HOUSING AND IMMIGRATION DOMINATE. VOX EYES A SHARE OF POWER.',
  draw: illoVote,
};

const MID_C: Story = {
  kicker: 'CYBER - USA',
  headline: 'US AIR FORCE CLOUD HACKED',
  deck: 'HACKERS BREACHED THE AIR FORCE FLAGSHIP CLOUD ONE COMPUTING PLATFORM, REUTERS REPORTS.',
  draw: illoCloud,
};

const LOW_A: Story = {
  kicker: 'SECURITY - N. KOREA',
  headline: 'KIM VOWS NUCLEAR BUILDUP',
  deck: 'NORTH KOREA LEADER CALLS THE BUILDUP IRREVERSIBLE AND BLAMES US HOSTILITY.',
  draw: illoMissile,
};

const LOW_B: Story = {
  kicker: 'CONFLICT - GAZA',
  headline: '9 KILLED IN GAZA',
  deck: 'ISRAELI TROOPS KILLED NINE PEOPLE, INCLUDING A HAMAS-APPOINTED DEPUTY EDUCATION MINISTER.',
  draw: illoGaza,
};

const LOW_C: Story = {
  kicker: 'DISASTER - INDONESIA',
  headline: 'MINE FLOOD KILLS 13',
  deck: 'MORE THAN A DOZEN DIED IN AN INDONESIA GOLD MINE FLOOD. RESCUERS SEARCH FOR THE TRAPPED.',
  draw: illoMine,
};

const BRIEFS =
  'GERMANY DETAINED TWO IRAQIS OVER A SYNAGOGUE PLOT - CHINA SLAMS PLANNED US TARIFFS - MUMBAI MARKS 18 YEARS SINCE THE 26/11 ATTACKS - DUTERTE RULES OUT RESIGNING - BELGIUM OPENS EUROPE BIGGEST SATELLITE FACTORY - UK PUTS 100,000 RESERVISTS ON STANDBY';

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function render(): void {
  fill(0, 0, W, H, PAPER);

  // Masthead.
  drawTextCentred(512, 22, 'THE WORLD IN ONE DAY', 6, INK);
  drawTextCentred(512, 74, 'FRIDAY, 27 NOVEMBER 2026', 2, INK);
  rule(28, 98, 968, 3, INK);
  rule(28, 104, 968, 1, INK);

  // Lead row: the two biggest stories.
  drawPanel(LEAD_A, 28, 118, 472, 282, true, 92, 30, 16);
  drawPanel(LEAD_B, 524, 118, 472, 282, true, 92, 30, 16);
  rule(28, 412, 968, 2, INK);

  // Middle row: EU budget, Spain vote, Cloud One hack.
  drawPanel(MID_A, 28, 424, 312, 238, false, 60, 22, 15);
  drawPanel(MID_B, 356, 424, 312, 238, false, 60, 22, 15);
  drawPanel(MID_C, 684, 424, 312, 238, false, 60, 22, 15);
  rule(28, 674, 968, 2, INK);

  // Bottom row: Kim, Gaza, Indonesia mine.
  drawPanel(LOW_A, 28, 686, 312, 204, false, 52, 22, 15);
  drawPanel(LOW_B, 356, 686, 312, 204, false, 52, 22, 15);
  drawPanel(LOW_C, 684, 686, 312, 204, false, 52, 22, 15);
  rule(28, 902, 968, 2, INK);

  // Footer: the rest of the day in brief.
  drawText(28, 910, 'ALSO TODAY', 2, RED);
  drawWrapped(28, 928, BRIEFS, 2, 80, 16, INK);
  drawTextCentred(512, 1000, 'SOURCES: REUTERS - INSHORTS - 27 NOVEMBER 2026', 2, GREY);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function main(): void {
  render();
  const png = encodePng();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'entry.png');
  writeFileSync(outPath, png);
  console.log(`wrote ${outPath} (${png.length} bytes, ${W}x${H})`);
}

main();
