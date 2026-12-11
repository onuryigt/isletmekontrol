// Uygulama simgelerini bağımlılık olmadan üretir (düz PNG). Çalıştırma:
// npm run icons -w apps/web
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const BG = [0x4f, 0x5b, 0xd5];
const FG = [0xff, 0xff, 0xff];

// Simge 100x100 birimlik bir ızgarada tanımlanır: dükkân cephesi.
const shapes = [
  { x: 22, y: 28, w: 56, h: 12, r: 3 }, // tente
  { x: 27, y: 40, w: 46, h: 34, r: 2 }, // gövde
];
const holes = [
  { x: 33, y: 47, w: 14, h: 27, r: 1 }, // kapı
  { x: 53, y: 47, w: 14, h: 12, r: 1 }, // vitrin
];

function inRound(px, py, s) {
  if (px < s.x || py < s.y || px >= s.x + s.w || py >= s.y + s.h) return false;
  const cx = Math.min(Math.max(px, s.x + s.r), s.x + s.w - s.r);
  const cy = Math.min(Math.max(py, s.y + s.r), s.y + s.h - s.r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= s.r ** 2;
}

function render(size, { maskable }) {
  const scale = size / 100;
  // Maskelenebilir simgede içerik güvenli bölgeye (ortadaki %80) sığar.
  const inset = maskable ? 10 : 0;
  const k = maskable ? 0.8 : 1;
  const px = Buffer.alloc(size * size * 4);
  const SS = 3; // kenar yumuşatma için alt örnekleme
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const ux = (x + (sx + 0.5) / SS) / scale;
          const uy = (y + (sy + 0.5) / SS) / scale;
          const inBg = maskable || inRound(ux, uy, { x: 0, y: 0, w: 100, h: 100, r: 22 });
          if (!inBg) continue;
          bg++;
          const gx = (ux - inset) / k, gy = (uy - inset) / k;
          if (shapes.some((s) => inRound(gx, gy, s)) && !holes.some((s) => inRound(gx, gy, s))) fg++;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      const a = bg / n;
      const f = bg ? fg / bg : 0;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(BG[c] * (1 - f) + FG[c] * f);
      px[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, size, px);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(join(out, 'icon-192.png'), render(192, { maskable: false }));
writeFileSync(join(out, 'icon-512.png'), render(512, { maskable: false }));
writeFileSync(join(out, 'icon-maskable-512.png'), render(512, { maskable: true }));
writeFileSync(join(out, 'apple-touch-icon.png'), render(180, { maskable: true }));
console.log('Simgeler yazıldı:', out);
