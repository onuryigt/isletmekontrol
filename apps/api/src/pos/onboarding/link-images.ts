/**
 * Menü bağlantısındaki görseller: hangilerinin menü olabileceği seçilir, küçükler
 * alt alta birleştirilir, uzun şeritler boş satırlardan bölünür. Sonuç, yapay zekâya
 * okunur boyda giden JPEG sayfalardır. Görsellerin içeriği burada yorumlanmaz.
 */
import type { DefaultTreeAdapterTypes } from 'parse5';
import sharp from 'sharp';
import { IMAGE_MAX_PIXELS } from '../../ai/file-question';
import { jpegScans, photoTurn } from '../../ai/question-file';

/** Bir sayfadan en çok bu kadar görsel indirilir. */
export const MAX_IMAGES = 60;
/** Kişiye en çok bu kadar menü sayfası gösterilir. */
export const MAX_SHEETS = 30;
const SHEET_WIDTH = 1400;
/** Sayfa boyu / eni. Bundan uzunu modelde küçültülünce yazı okunmaz olur. */
const RATIO = 2;
const MAX_BYTES = 1_400_000;
const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif']);

type Element = DefaultTreeAdapterTypes.Element;

/** srcset içindeki en geniş adres. Adreslerin içinde virgül olabilir (Wix, Cloudinary). */
function widest(srcset: string) {
  let best = '';
  let size = -1;
  for (const m of srcset.matchAll(/(\S+?)(?:\s+([\d.]+)[wx])?\s*(?:,\s+|,?$)/g)) {
    const n = Number(m[2] ?? 1);
    if (n > size) { best = m[1]; size = n; }
  }
  return best;
}

/** Wix küçültülmüş (sayfa ilk açılırken bulanık) kopya gösterir; özgün dosya aynı kimlikle durur. */
function original(url: URL) {
  if (url.hostname === 'static.wixstatic.com') {
    const id = /^\/media\/[^/]+/.exec(url.pathname)?.[0];
    if (id) return new URL(id, url).href;
  }
  return url.href;
}

/** Simge ve düğmeler: sayfada görünen alanı menü yazısı taşıyamayacak kadar küçük. */
function tiny(attrs: Record<string, string>) {
  // Bulanık yer tutucu gerçek boyu göstermez.
  const shown = /\/fill\/w_(\d+),h_(\d+)(?!.*blur_)/.exec(attrs.src ?? '');
  const w = Number(attrs.width || shown?.[1]);
  const h = Number(attrs.height || shown?.[2]);
  return w > 1 && h > 1 && w * h < 160 * 160;
}

/** Görselin sitedeki yeri: varsa bulunduğu kategori sekmesinin adı. */
export type MenuImage = { url: string; label: string };

export function imageUrls(elements: { el: Element; label: string }[], base: string): MenuImage[] {
  const found = new Map<string, string>();
  let label = '';
  const add = (raw: string | undefined) => {
    const value = raw?.trim();
    if (!value || /^data:/i.test(value) || !URL.canParse(value, base)) return false;
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || /\.svg$/i.test(url.pathname)) return false;
    url.hash = '';
    const href = original(url);
    if (found.size < MAX_IMAGES && !found.has(href)) found.set(href, label);
    return true;
  };
  for (const { el, label: place } of elements) {
    label = place;
    const a = Object.fromEntries(el.attrs.map(({ name, value }) => [name, value]));
    if (el.tagName === 'img') {
      if (tiny(a) || /\blogo\b/i.test(`${a.alt ?? ''} ${a.class ?? ''}`)) continue;
      // Geç yüklenen sayfada src yer tutucudur; asıl adres data-* içindedir.
      [widest(a['data-srcset'] ?? ''), a['data-src'], a['data-lazy-src'], a['data-original'], widest(a.srcset ?? ''), a.src].some(add);
    } else {
      const css = /background(?:-image)?\s*:[^;]*url\(\s*["']?([^"')]+)/i.exec(a.style ?? '');
      if (css) add(css[1]);
    }
  }
  return [...found].map(([url, place]) => ({ url, label: place }));
}

type Piece = { data: Buffer; width: number; height: number };

/** Bölme yeri: son çeyrekte, satırların en düz (yazısız) olduğu en uzun aralığın ortası. */
function cutAt(gray: Buffer, stride: number, top: number, limit: number) {
  const from = top + Math.floor(limit * 0.75);
  const to = top + limit;
  let best = to;
  let length = 0;
  let start = -1;
  for (let y = from; y <= to; y++) {
    let min = 255;
    let max = 0;
    if (y < to) for (let x = 0; x < stride; x++) {
      const v = gray[y * stride + x];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (y < to && max - min <= 12) { if (start < 0) start = y; continue; }
    if (start >= 0 && y - start > length) { length = y - start; best = start + Math.floor(length / 2); }
    start = -1;
  }
  return best;
}

async function pieces(bytes: Buffer): Promise<Piece[]> {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && jpegScans(bytes) > 100) return [];
  const input = { limitInputPixels: IMAGE_MAX_PIXELS };
  const meta = await sharp(bytes, input).metadata();
  if (!meta.format || !FORMATS.has(meta.format) || !meta.width || !meta.height || meta.width < 300 || meta.height < 60) return [];
  // Saydam zeminli menüde açık renk yazı beyaz sayfada kaybolur; zemin yazının tersi seçilir.
  let background = '#ffffff';
  if (meta.hasAlpha) {
    const small = await sharp(bytes, input).resize(64, 64, { fit: 'fill' }).ensureAlpha().toColourspace('srgb').raw().toBuffer();
    let light = 0;
    let weight = 0;
    for (let i = 0; i < small.length; i += 4) {
      light += (small[i] * 0.3 + small[i + 1] * 0.59 + small[i + 2] * 0.11) * small[i + 3];
      weight += small[i + 3];
    }
    if (!weight) return [];
    if (weight < 0.9 * 255 * 64 * 64 && light / weight > 170) background = '#202020';
  }
  const { data, info } = await sharp(bytes, { ...input, failOn: 'error' }).rotate()
    .resize({ width: SHEET_WIDTH, withoutEnlargement: true }).flatten({ background }).toColourspace('srgb')
    .removeAlpha().raw().timeout({ seconds: 20 }).toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const raw = { raw: { width, height, channels } };
  const limit = Math.round(width * RATIO);
  if (height <= limit) return [{ data: await sharp(data, raw).png({ compressionLevel: 1 }).toBuffer(), width, height }];
  const stride = 96;
  const gray = await sharp(data, raw).resize(stride, height, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer();
  const out: Piece[] = [];
  for (let top = 0; top < height;) {
    const end = height - top <= limit ? height : cutAt(gray, stride, top, limit);
    const part = await sharp(data, raw).extract({ left: 0, top, width, height: end - top }).png({ compressionLevel: 1 }).toBuffer();
    out.push({ data: part, width, height: end - top });
    top = end;
  }
  return out;
}

async function sheet(parts: Piece[]) {
  const width = Math.max(...parts.map(p => p.width));
  const height = parts.reduce((sum, p) => sum + p.height, 0);
  let top = 0;
  const layers = parts.map(p => {
    const layer = { input: p.data, left: Math.floor((width - p.width) / 2), top };
    top += p.height;
    return layer;
  });
  const flat = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite(layers).png({ compressionLevel: 1 }).toBuffer();
  for (const quality of [88, 75, 55, 35]) {
    const jpeg = await sharp(flat).jpeg({ quality }).toBuffer();
    if (jpeg.length <= MAX_BYTES) return 'data:image/jpeg;base64,' + jpeg.toString('base64');
  }
  return null;
}

/** `null` olan görsel indirilememiştir. Sayfaların sırası sitedeki sıradır. */
export async function menuSheets(images: { bytes: Buffer | null; label: string }[]) {
  const sheets: string[] = [];
  const labels: string[] = [];
  let current = '';
  let missing = 0;
  let group: Piece[] = [];
  const flush = async () => {
    if (!group.length) return;
    const parts = group;
    group = [];
    const image = sheets.length < MAX_SHEETS ? await photoTurn(() => sheet(parts)) : null;
    if (image) { sheets.push(image); labels.push(current); } else missing++;
  };
  for (const { bytes, label } of images) {
    // Ayrı kategorilerin görselleri aynı sayfaya konmaz.
    if (label !== current) { await flush(); current = label; }
    if (!bytes) { missing++; continue; }
    if (sheets.length >= MAX_SHEETS) { missing++; continue; }
    const parts = await photoTurn(() => pieces(bytes)).catch(() => { missing++; return [] as Piece[]; });
    for (const part of parts) {
      const width = Math.max(part.width, ...group.map(p => p.width));
      const height = group.reduce((sum, p) => sum + p.height, part.height);
      if (group.length && height > width * RATIO) await flush();
      group.push(part);
    }
  }
  await flush();
  return { images: sheets, labels, missing };
}
