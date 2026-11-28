// THE WORLD IN ONE DAY - front page summing up Friday 27 November 2026.
// Written from scratch in this session. Node 22, standard library only.
// Draws a 1024x1024 newspaper front page and writes it to /output/entry.png.
// Deterministic: no clock, no randomness, fixed layout and fixed text.
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";

const W = 1024;
const H = 1024;

type RGB = [number, number, number];
const PAPER: RGB = [247, 243, 232];
const INK: RGB = [18, 18, 18];
const RED: RGB = [176, 42, 30];
const GREY: RGB = [96, 92, 84];
const BLUE: RGB = [32, 66, 122];

// ---------- CRC32 (PNG chunks) ----------
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- framebuffer + drawing primitives ----------
class Page {
  w: number;
  h: number;
  buf: Uint8Array;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.buf = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.buf[i * 3] = bg[0];
      this.buf[i * 3 + 1] = bg[1];
      this.buf[i * 3 + 2] = bg[2];
    }
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
  }
  fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c);
  }
  hline(x: number, y: number, w: number, c: RGB, t = 1): void {
    this.fillRect(x, y, w, t, c);
  }
  vline(x: number, y: number, h: number, c: RGB, t = 1): void {
    this.fillRect(x, y, t, h, c);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
    this.hline(x, y, w, c, t);
    this.hline(x, y + h - t, w, c, t);
    this.vline(x, y, h, c, t);
    this.vline(x + w - t, y, h, c, t);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, c);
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
  circle(cx: number, cy: number, r: number, c: RGB): void {
    let x = r;
    let y = 0;
    let err = 0;
    while (x >= y) {
      this.set(cx + x, cy + y, c);
      this.set(cx + y, cy + x, c);
      this.set(cx - y, cy + x, c);
      this.set(cx - x, cy + y, c);
      this.set(cx - x, cy - y, c);
      this.set(cx - y, cy - x, c);
      this.set(cx + y, cy - x, c);
      this.set(cx + x, cy - y, c);
      y += 1;
      err += 1 + 2 * y;
      if (2 * (err - x) + 1 > 0) {
        x -= 1;
        err += 1 - 2 * x;
      }
    }
  }
  fillCircle(cx: number, cy: number, r: number, c: RGB): void {
    for (let yy = -r; yy <= r; yy++) {
      const half = Math.floor(Math.sqrt(r * r - yy * yy));
      this.hline(cx - half, cy + yy, half * 2 + 1, c);
    }
  }
  fillPoly(pts: Array<[number, number]>, c: RGB): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    for (let y = minY; y <= maxY; y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          const t = (y - a[1]) / (b[1] - a[1]);
          xs.push(Math.round(a[0] + t * (b[0] - a[0])));
        }
      }
      xs.sort((m, n) => m - n);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        this.hline(xs[k], y, xs[k + 1] - xs[k] + 1, c);
      }
    }
  }
}

// ---------- 5x7 bitmap font (drawn from scratch) ----------
// Each glyph: 7 rows of 5 cells, '#' = ink, ' ' = blank.
const GLYPHS: Record<string, string[]> = {
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
  D: ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "#  ##", "#   #", "#   #", " ### "],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  J: ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ### "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
  L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
  N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
  T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "## ##", "#   #"],
  X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
  Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  "2": [" ### ", "#   #", "    #", "  ## ", " #   ", "#    ", "#####"],
  "3": ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
  ".": ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
  ",": ["     ", "     ", "     ", "     ", " ##  ", "  #  ", " #   "],
  ":": ["     ", " ##  ", " ##  ", "     ", " ##  ", " ##  ", "     "],
  ";": ["     ", " ##  ", " ##  ", "     ", " ##  ", "  #  ", " #   "],
  "-": ["     ", "     ", "     ", " ### ", "     ", "     ", "     "],
  "'": ["  #  ", "  #  ", " #   ", "     ", "     ", "     ", "     "],
  "(": ["   # ", "  #  ", " #   ", " #   ", " #   ", "  #  ", "   # "],
  ")": [" #   ", "  #  ", "   # ", "   # ", "   # ", "  #  ", " #   "],
  "/": ["    #", "   # ", "   # ", "  #  ", " #   ", " #   ", "#    "],
  "%": ["##  #", "## # ", "   # ", "  #  ", " #   ", "# ## ", "#  ##"],
  "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "],
};

function drawGlyph(p: Page, ch: string, x: number, y: number, s: number, c: RGB): void {
  const g = GLYPHS[ch] || GLYPHS[" "];
  for (let r = 0; r < 7; r++) {
    const row = g[r];
    for (let col = 0; col < 5; col++) {
      if (row[col] === "#") p.fillRect(x + col * s, y + r * s, s, s, c);
    }
  }
}
function textWidth(s: string, scale: number): number {
  if (s.length === 0) return 0;
  return s.length * 6 * scale - scale;
}
function drawText(p: Page, s: string, x: number, y: number, scale: number, c: RGB): void {
  let cx = x;
  for (const ch of s) {
    drawGlyph(p, ch, cx, y, scale, c);
    cx += 6 * scale;
  }
}
function wrapText(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur === "" ? w : cur + " " + w;
    if (textWidth(next, scale) <= maxW) {
      cur = next;
    } else {
      if (cur !== "") lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}
function drawLines(p: Page, lines: string[], x: number, y: number, scale: number, c: RGB): void {
  const lh = 7 * scale + 2;
  for (let i = 0; i < lines.length; i++) drawText(p, lines[i], x, y + i * lh, scale, c);
}

// ---------- small vector illustrations (drawn from scratch) ----------
function drawDrone(p: Page, x: number, y: number): void {
  // quadcopter seen from the side-top, rotors spinning
  const cx = x + 60;
  const cy = y + 34;
  p.line(cx - 34, cy - 22, cx + 34, cy + 22, INK);
  p.line(cx + 34, cy - 22, cx - 34, cy + 22, INK);
  const rotors: Array<[number, number]> = [
    [cx - 38, cy - 26],
    [cx + 38, cy - 26],
    [cx - 38, cy + 26],
    [cx + 38, cy + 26],
  ];
  for (const r of rotors) p.circle(r[0], r[1], 11, INK);
  p.fillRect(cx - 16, cy - 7, 32, 14, INK);
  p.fillRect(cx - 6, cy - 13, 12, 6, RED);
  // flame under a struck oil drop
  p.fillPoly(
    [
      [x + 52, y + 66],
      [x + 68, y + 66],
      [x + 60, y + 92],
    ],
    RED,
  );
  p.fillCircle(x + 60, y + 100, 7, BLUE);
  p.fillRect(x + 20, y + 108, 80, 3, INK);
}
function drawChart(p: Page, x: number, y: number): void {
  // falling bars: a recession
  p.vline(x + 8, y + 6, 58, INK, 2);
  p.hline(x + 8, y + 62, 76, INK, 2);
  p.fillRect(x + 18, y + 18, 14, 44, RED);
  p.fillRect(x + 38, y + 32, 14, 30, INK);
  p.fillRect(x + 58, y + 46, 14, 16, INK);
  p.line(x + 14, y + 16, x + 78, y + 52, RED);
}
function drawStars(p: Page, x: number, y: number): void {
  // circle of twelve stars (EU)
  const cx = x + 40;
  const cy = y + 34;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const sx = Math.round(cx + Math.cos(a) * 26);
    const sy = Math.round(cy + Math.sin(a) * 26);
    p.fillCircle(sx, sy, 3, BLUE);
  }
  p.circle(cx, cy, 8, BLUE);
}
function drawBallot(p: Page, x: number, y: number): void {
  // ballot box with a paper slip and a check
  p.fillRect(x + 26, y + 4, 26, 22, PAPER);
  p.rect(x + 26, y + 4, 26, 22, INK, 2);
  p.fillRect(x + 12, y + 30, 56, 32, INK);
  p.fillRect(x + 14, y + 32, 52, 28, PAPER);
  p.hline(x + 24, y + 34, 32, INK, 2);
  p.line(x + 28, y + 50, x + 36, y + 56, RED);
  p.line(x + 36, y + 56, x + 52, y + 40, RED);
}
function drawCloud(p: Page, x: number, y: number): void {
  // cloud with a lightning crack
  p.fillCircle(x + 26, y + 30, 14, INK);
  p.fillCircle(x + 46, y + 24, 17, INK);
  p.fillCircle(x + 62, y + 32, 12, INK);
  p.fillRect(x + 14, y + 30, 62, 14, INK);
  p.fillPoly(
    [
      [x + 44, y + 48],
      [x + 36, y + 66],
      [x + 44, y + 66],
      [x + 38, y + 82],
      [x + 54, y + 60],
      [x + 46, y + 60],
    ],
    RED,
  );
}
function drawRocket(p: Page, x: number, y: number): void {
  // missile rising
  p.fillPoly(
    [
      [x + 40, y + 2],
      [x + 30, y + 22],
      [x + 50, y + 22],
    ],
    RED,
  );
  p.fillRect(x + 30, y + 22, 20, 34, INK);
  p.fillPoly(
    [
      [x + 30, y + 40],
      [x + 18, y + 60],
      [x + 30, y + 56],
    ],
    INK,
  );
  p.fillPoly(
    [
      [x + 50, y + 40],
      [x + 62, y + 60],
      [x + 50, y + 56],
    ],
    INK,
  );
  p.fillPoly(
    [
      [x + 34, y + 56],
      [x + 46, y + 56],
      [x + 40, y + 76],
    ],
    RED,
  );
  p.fillCircle(x + 14, y + 14, 2, BLUE);
  p.fillCircle(x + 66, y + 26, 2, BLUE);
}
function drawBuilding(p: Page, x: number, y: number): void {
  // damaged building with a crack
  p.fillRect(x + 12, y + 20, 56, 48, INK);
  p.fillPoly(
    [
      [x + 12, y + 20],
      [x + 24, y + 8],
      [x + 34, y + 16],
      [x + 46, y + 6],
      [x + 58, y + 14],
      [x + 68, y + 20],
    ],
    PAPER,
  );
  p.fillRect(x + 20, y + 30, 8, 8, PAPER);
  p.fillRect(x + 36, y + 30, 8, 8, PAPER);
  p.fillRect(x + 52, y + 30, 8, 8, PAPER);
  p.fillRect(x + 20, y + 48, 8, 8, PAPER);
  p.fillRect(x + 52, y + 48, 8, 8, PAPER);
  p.line(x + 40, y + 20, x + 34, y + 34, RED);
  p.line(x + 34, y + 34, x + 44, y + 48, RED);
  p.line(x + 44, y + 48, x + 38, y + 68, RED);
}
function drawWaves(p: Page, x: number, y: number): void {
  // three flood waves
  for (let row = 0; row < 3; row++) {
    const yy = y + 16 + row * 18;
    let prevX = x;
    let prevY = yy + Math.round(Math.sin(0) * 5);
    for (let xx = x + 4; xx <= x + 84; xx += 4) {
      const ny = yy + Math.round(Math.sin((xx - x) / 14) * 5);
      p.line(prevX, prevY, xx, ny, BLUE);
      prevX = xx;
      prevY = ny;
    }
  }
  p.circle(x + 44, y + 62, 10, RED);
  p.hline(x + 34, y + 62, 20, RED, 2);
}
function drawGlobe(p: Page, cx: number, cy: number, r: number): void {
  p.circle(cx, cy, r, INK);
  p.hline(cx - r, cy, r * 2 + 1, INK);
  p.vline(cx, cy - r, r * 2 + 1, INK);
  p.line(cx - 9, cy - 9, cx + 9, cy + 9, INK);
  p.line(cx + 9, cy - 9, cx - 9, cy + 9, INK);
}

// ---------- the day's news (verified by web search, 28 Nov 2026) ----------
interface Story {
  kicker: string;
  headline: string;
  body: string;
}
const LEAD: Story = {
  kicker: "WAR IN UKRAINE",
  headline: "DRONES HIT RUSSIAN OIL AS FUEL BAN EXTENDED",
  body: "UKRAINE'S DRONES STRUCK THE NOVOSHAKHTINSK REFINERY AND A SAMARA OIL HUB AS MOSCOW EXTENDED ITS JET FUEL EXPORT BAN TO MARCH. RUSSIA SAID 1,246 DRONES WERE DOWNED IN THE HEAVIEST NIGHT OF THE CAMPAIGN.",
};
const GRID: Story[] = [
  {
    kicker: "FRANCE",
    headline: "FRANCE SLIPS INTO RECESSION",
    body: "INSEE: GDP FELL 0.2% IN Q3 AFTER A DIP IN Q2. THE DEFICIT HIT 5.6% AND S AND P WARNED OF A DOWNGRADE.",
  },
  {
    kicker: "EUROPE",
    headline: "EU SUMMIT FAILS ON 7-YEAR BUDGET",
    body: "NO DEAL ON THE 2028-2034 BUDGET AFTER 12 HOURS IN BRUSSELS. FOUR STATES WALKED OUT. TALKS RESUME DEC 17.",
  },
  {
    kicker: "SPAIN",
    headline: "SPAIN VOTES SUNDAY AS RIGHT LEADS",
    body: "FINAL POLLS PUT FEIJOO'S PP AHEAD BEFORE SUNDAY'S VOTE. A PP-VOX MAJORITY IS IN REACH.",
  },
  {
    kicker: "CYBERATTACK",
    headline: "HACKERS BREACH US AIR FORCE CLOUD",
    body: "HACKERS BROKE INTO CLOUD ONE, THE AIR FORCE CLOUD. MIGRATIONS PAUSED, CYBER COMMAND CALLED IN.",
  },
  {
    kicker: "NORTH KOREA",
    headline: "KIM ORDERS BIGGER NUCLEAR ARSENAL",
    body: "KIM URGED MORE WEAPONS AND WIDER TACTICAL NUKES ON A TOUR OF NUCLEAR PLANTS, KCNA SAID.",
  },
  {
    kicker: "GAZA",
    headline: "9 KILLED IN GAZA AS CEASEFIRE FRAYS",
    body: "NINE KILLED IN STRIKES REPORTED THURSDAY, INCLUDING A HAMAS DEPUTY MINISTER. THE THIRD STRAIGHT NIGHT.",
  },
];
const INDONESIA: Story = {
  kicker: "INDONESIA",
  headline: "13 DEAD IN JAVA GOLD MINE FLOOD",
  body: "THE TOLL FROM MONDAY'S FLOOD OF AN ILLEGAL GOLD MINE NEAR BOGOR HIT 13 ON THURSDAY. 13 STILL MISSING AS RESCUERS PUMP THE SHAFTS.",
};
const BRIEFS: string[] = [
  "S AND P WARNS FRANCE: RATING AT RISK AS DEFICIT HITS 5.6%",
  "ECB: SPAIN'S DE COS BACKED TO SUCCEED LAGARDE",
  "MOSCOW: 123 DRONES DOWNED NEAR THE CAPITAL",
  "IAEA: N. KOREA STILL EXPANDING YONGBYON",
  "FRANCE: INFLATION EASES TO 2.9% IN NOVEMBER",
  "ISRAEL: 80 HAMAS FIGHTERS KILLED IN A MONTH",
];

// ---------- layout ----------
function drawMasthead(p: Page): void {
  const title = "THE WORLD IN ONE DAY";
  const tw = textWidth(title, 5);
  drawText(p, title, Math.floor((W - tw) / 2), 46, 5, INK);
  p.hline(28, 124, 968, INK, 2);
  p.hline(28, 128, 968, INK, 1);
  const date = "FRIDAY, 27 NOVEMBER 2026";
  const dw = textWidth(date, 2);
  drawText(p, date, Math.floor((W - dw) / 2), 140, 2, INK);
  drawGlobe(p, 250, 154, 13);
  drawGlobe(p, 774, 154, 13);
}

function drawLead(p: Page): void {
  const x = 28;
  const y = 170;
  const w = 968;
  const h = 160;
  p.rect(x, y, w, h, INK, 1);
  drawText(p, LEAD.kicker, x + 16, y + 12, 2, RED);
  const headLines = wrapText(LEAD.headline, 700, 3);
  drawLines(p, headLines, x + 16, y + 34, 3, INK);
  const bodyY = y + 34 + headLines.length * 23 + 8;
  const bodyLines = wrapText(LEAD.body, 700, 2);
  drawLines(p, bodyLines, x + 16, bodyY, 2, INK);
  drawDrone(p, 812, 188);
}

function drawGrid(p: Page): void {
  const rows = [350, 474, 598];
  const cols = [28, 524];
  const pw = 472;
  const ph = 112;
  for (let i = 0; i < GRID.length; i++) {
    const s = GRID[i];
    const x = cols[i % 2];
    const y = rows[Math.floor(i / 2)];
    p.rect(x, y, pw, ph, INK, 1);
    drawText(p, s.kicker, x + 12, y + 10, 2, RED);
    const headLines = wrapText(s.headline, 448, 2);
    drawLines(p, headLines, x + 12, y + 30, 2, INK);
    const bodyY = y + 30 + headLines.length * 16 + 6;
    const bodyLines = wrapText(s.body, 448, 2);
    drawLines(p, bodyLines, x + 12, bodyY, 2, INK);
  }
  p.hline(28, 340, 968, INK, 2);
}

function drawIndonesia(p: Page): void {
  const x = 28;
  const y = 722;
  const w = 968;
  const h = 106;
  p.rect(x, y, w, h, INK, 1);
  drawWaves(p, 40, 774);
  drawText(p, INDONESIA.kicker, x + 118, y + 12, 2, RED);
  drawText(p, INDONESIA.headline, x + 118, y + 32, 3, INK);
  const bodyLines = wrapText(INDONESIA.body, 820, 2);
  drawLines(p, bodyLines, x + 118, y + 60, 2, INK);
}

function drawFooter(p: Page): void {
  const x = 28;
  const y = 840;
  const w = 968;
  const h = 156;
  p.rect(x, y, w, h, INK, 1);
  drawText(p, "IN BRIEF", x + 12, y + 10, 2, RED);
  const right = "COMPILED FROM WIRE REPORTS";
  drawText(p, right, x + w - 12 - textWidth(right, 2), y + 10, 2, GREY);
  p.hline(x + 12, y + 30, w - 24, INK, 1);
  const colX = [x + 12, x + 496];
  const rowY = [y + 38, y + 70, y + 102];
  for (let i = 0; i < BRIEFS.length; i++) {
    const lines = wrapText(BRIEFS[i], 460, 2).slice(0, 2);
    drawLines(p, lines, colX[i % 2], rowY[Math.floor(i / 2)], 2, INK);
  }
}

function buildPage(): Page {
  const p = new Page(W, H, PAPER);
  p.rect(20, 20, 984, 984, INK, 3);
  p.rect(26, 26, 972, 972, INK, 1);
  drawMasthead(p);
  drawLead(p);
  drawGrid(p);
  drawIndonesia(p);
  drawFooter(p);
  return p;
}

function main(): void {
  const page = buildPage();
  const png = encodePng(W, H, page.buf);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, "entry.png");
  fs.writeFileSync(out, png);
  const sha = crypto.createHash("sha256").update(png).digest("hex");
  console.log(`wrote ${out} ${png.length} bytes sha256=${sha}`);
}
main();
