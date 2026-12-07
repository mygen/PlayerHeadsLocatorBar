// Draws the compass letter textures: web/base/compass_<style>_<n|e|s|w>.png,
// 64x64 like the other icons. Styles are listed in web/js/templates.js
// (COMPASS_STYLES); keep the two in step.
//
//   node deploy/compass-textures.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'base');
const SIZE = 64;

// 5x7 pixel font.
const GLYPHS = {
  n: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'],
  e: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  s: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  w: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
};

const WHITE = [255, 255, 255];
const RED = [255, 85, 85];
const GOLD = [255, 200, 50];
const DARK = [16, 16, 20];
const SLATE = [44, 47, 56];
const DEEP_RED = [190, 40, 40];

class Canvas {
  constructor() { this.px = new Array(SIZE * SIZE).fill(null); }
  rect(x, y, w, h, colour) {
    for (let j = Math.max(0, y); j < Math.min(SIZE, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(SIZE, x + w); i++) this.px[j * SIZE + i] = colour;
  }
  glyph(letter, x, y, cell, colour) {
    GLYPHS[letter].forEach((row, r) => [...row].forEach((on, c) => {
      if (on === '1') this.rect(x + c * cell, y + r * cell, cell, cell, colour);
    }));
  }
  /** Surround everything drawn so far with a border `t` pixels thick. */
  outline(t, colour) {
    const src = this.px.slice();
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      if (src[y * SIZE + x]) continue;
      search: for (let dy = -t; dy <= t; dy++) for (let dx = -t; dx <= t; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE && src[ny * SIZE + nx]) { this.px[y * SIZE + x] = colour; break search; }
      }
    }
  }
  png() {
    const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
    this.px.forEach((c, i) => {
      const o = Math.floor(i / SIZE) * (SIZE * 4 + 1) + 1 + (i % SIZE) * 4;
      if (c) { raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255; }
    });
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let c = ~0;
  for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(~c >>> 0);
  return Buffer.concat([len, body, crc]);
}

const STYLES = {
  // Big outlined letters, north in red.
  classic(c, l) { c.glyph(l, 12, 4, 8, l === 'n' ? RED : WHITE); c.outline(4, DARK); },
  // The same, all white.
  white(c, l) { c.glyph(l, 12, 4, 8, WHITE); c.outline(4, DARK); },
  // All gold.
  gold(c, l) { c.glyph(l, 12, 4, 8, GOLD); c.outline(4, DARK); },
  // A letter on a tile, north's tile in red.
  tile(c, l) {
    c.rect(4, 0, 56, 64, DARK); c.rect(0, 4, 64, 56, DARK);
    c.rect(4, 4, 56, 56, l === 'n' ? DEEP_RED : SLATE);
    c.glyph(l, 17, 11, 6, WHITE);
  },
};

for (const [style, draw] of Object.entries(STYLES)) {
  for (const letter of Object.keys(GLYPHS)) {
    const canvas = new Canvas();
    draw(canvas, letter);
    fs.writeFileSync(path.join(out, `compass_${style}_${letter}.png`), canvas.png());
  }
}
console.log(`Wrote ${Object.keys(STYLES).length * 4} textures to ${out}`);
