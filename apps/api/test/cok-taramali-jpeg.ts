/**
 * Geçerli, gri, `side` piksellik (8'in katı) aşamalı JPEG: bir renk taraması ve
 * istenen sayıda boş tarama. Küçük dosyayla uzun çözme süresi üretir.
 */
export function manyScans(side: number, empty: number): Buffer {
  const part = (marker: number, body: number[]) => Buffer.from([0xff, marker, 0, body.length + 2, ...body]);
  const bits = (s: string) => Buffer.from(s.padEnd(Math.ceil(s.length / 8) * 8, '1').match(/.{8}/g)!.flatMap((b) => (parseInt(b, 2) === 255 ? [255, 0] : [parseInt(b, 2)])));
  const blocks = (side / 8) ** 2;
  // AC tablosu: '0' = 16384 ve üstü boş blok (14 ek bit), '10' = bir boş blok.
  let run = '';
  let left = blocks;
  for (; left >= 16_384; left -= Math.min(left, 32_767)) run += `0${(Math.min(left, 32_767) - 16_384).toString(2).padStart(14, '0')}`;
  run += '10'.repeat(left);
  const scan = bits(run);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    part(0xdb, [0, ...Array<number>(64).fill(16)]),
    part(0xc2, [8, side >> 8, side & 255, side >> 8, side & 255, 1, 1, 0x11, 0]),
    part(0xc4, [0x00, 1, ...Array<number>(15).fill(0), 0]),
    part(0xc4, [0x10, 1, 1, ...Array<number>(14).fill(0), 0xe0, 0x00]),
    part(0xda, [1, 1, 0, 0, 0, 0]), bits('0'.repeat(blocks)),
    ...Array.from({ length: empty }, (_, i) => [part(0xda, [1, 1, 0, 1 + (i % 63), 1 + (i % 63), 0]), scan]).flat(),
    Buffer.from([0xff, 0xd9]),
  ]);
}
