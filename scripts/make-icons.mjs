// Generates the PWA PNG icons (emerald tile, gold ring, four-point star) with no dependencies.
import { deflateSync } from 'node:zlib';
import { existsSync, writeFileSync } from 'node:fs';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function render(size, maskable, opaque = false) {
  const SS = 3, px = Buffer.alloc(size * size * 4);
  const bgA = [10, 38, 30], bgB = [24, 70, 56], goldA = [236, 207, 140], goldB = [176, 134, 62];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + .5) / SS) / size * 2 - 1, v = (y + (sy + .5) / SS) / size * 2 - 1; // -1..1
      const r = Math.hypot(u, v); const k = maskable ? 1 : 0.8; // maskable keeps art inside the safe zone
      // rounded-square tile (full-bleed when maskable)
      const q = [Math.abs(u) - 0.78, Math.abs(v) - 0.78]; const sd = Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0)) + Math.min(Math.max(q[0], q[1]), 0) - 0.2;
      let col = null, a = 0;
      if (maskable || sd < 0) { col = mix(bgB, bgA, Math.min(1, r / 1.3)); a = 1; }
      if (col) {
        const gold = mix(goldA, goldB, (u + v + 2) / 4);
        const ring = Math.abs(r - 0.56 * k / 0.8 * 0.8) < 0.018 * (k === 1 ? 1 : 1.2);
        const star = (Math.abs(u) ** 0.55 + Math.abs(v) ** 0.55) < (0.34 * k) ** 0.55 * 1.0;
        if (ring || star) col = gold;
      }
      if (col) { acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255 * a; }
    }
    const n = SS * SS, o = (y * size + x) * 4, a = acc[3] / n;
    px[o] = a ? acc[0] / (a / 255 * n) : 0; px[o + 1] = a ? acc[1] / (a / 255 * n) : 0; px[o + 2] = a ? acc[2] / (a / 255 * n) : 0; px[o + 3] = a;
  }
  const bpp = opaque ? 3 : 4; const raw = Buffer.alloc((size * bpp + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px.copy(raw, y * (size * bpp + 1) + 1 + x * bpp, (y * size + x) * 4, (y * size + x) * 4 + bpp);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
for (const [name, size, maskable] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true], ['apple-touch-icon.png', 180, true]]) writeFileSync(new URL(`../public/${name}`, import.meta.url), render(size, maskable));
const iosIcons = new URL('../ios/App/App/Assets.xcassets/AppIcon.appiconset/', import.meta.url);
if (existsSync(iosIcons)) writeFileSync(new URL('AppIcon-512@2x.png', iosIcons), render(1024, true, true));
console.log('icons written');
