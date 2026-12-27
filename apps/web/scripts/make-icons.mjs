// Uygulama simgelerini bağımlılık olmadan üretir (düz PNG). Çalıştırma:
// npm run icons -w apps/web
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
// Büyük çizim src/design/BrandMark.tsx ile aynı 64 birimlik ızgaradadır.
const BG = [17, 17, 17];
const ROOF = [[5, 20], [59, 2], [59, 13], [5, 31]];
const RECEIPT = [[14, 34], [50, 22], [50, 55], [44, 62], [38, 55], [32, 62], [26, 55], [20, 62], [14, 55]];
const PARTS = [[ROOF, [255, 255, 255]], [RECEIPT, [255, 255, 255]]];

function inside(px, py, points) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function inRound(px, py, size, r) {
  const cx = Math.min(Math.max(px, r), size - r);
  const cy = Math.min(Math.max(py, r), size - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r ** 2;
}

/** `rounded`: köşesi yuvarlak kutu; değilse kare (köşeyi işletim sistemi keser). `margin`: işaretin çevresindeki boşluk. */
function render(size, { rounded, margin }) {
  const box = 64 + margin * 2;
  const px = Buffer.alloc(size * size * 4);
  const SS = 4; // kenar yumuşatma için alt örnekleme
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let n = 0;
      const sum = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const ux = ((x + (sx + 0.5) / SS) / size) * box;
          const uy = ((y + (sy + 0.5) / SS) / size) * box;
          if (rounded && !inRound(ux, uy, box, 17)) continue;
          n++;
          const color = PARTS.find(([points]) => inside(ux - margin, uy - margin, points))?.[1] ?? BG;
          for (let c = 0; c < 3; c++) sum[c] += color[c];
        }
      }
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = n ? Math.round(sum[c] / n) : 0;
      px[i + 3] = Math.round((n / (SS * SS)) * 255);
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

writeFileSync(join(out, 'icon-192.png'), render(192, { rounded: true, margin: 8 }));
writeFileSync(join(out, 'icon-512.png'), render(512, { rounded: true, margin: 8 }));
// Maskelenebilir simgede işaret güvenli bölgeye sığar.
writeFileSync(join(out, 'icon-maskable-512.png'), render(512, { margin: 20 }));
writeFileSync(join(out, 'apple-touch-icon.png'), render(180, { margin: 8 }));
console.log('Simgeler yazıldı:', out);
