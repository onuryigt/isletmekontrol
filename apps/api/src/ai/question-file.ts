/**
 * Dosyaya soru: yüklenen dosyanın iş başlamadan denetlenmesi. Dosya yalnız
 * bellekte işlenir; diske ya da günlüğe yazılmaz.
 */
import { inflateSync } from 'node:zlib';
import { UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';

import { tmsg } from '../i18n/msg';
import { IMAGE_MAX_PIXELS, IMAGE_MIN_SIDE, PDF, PDF_MAX_PAGES, TEXT } from './file-question';

export type FileLimit = 'PDF_PAGES' | 'PDF_BYTES' | 'PDF_TOKENS' | 'TEXT_BYTES' | 'IMAGE_PIXELS' | 'IMAGE_SIDE';

export function fileLimit(limit: FileLimit, actual: number, o: { max?: number; min?: number }) {
  const messages: Record<FileLimit, string> = {
    PDF_PAGES: tmsg('PDF en çok {max} sayfa olabilir; bu dosya {actual} sayfa.', { max: o.max ?? 0, actual }),
    PDF_BYTES: tmsg('PDF dosyalarının toplamı en çok {max} MB olabilir.', { max: Math.round((o.max ?? 0) / 1024 / 1024) }),
    PDF_TOKENS: tmsg('Bu PDF çok yoğun; onaylanan tutara sığmıyor. Daha az sayfayla yeniden deneyin. Kredi düşülmedi.'),
    TEXT_BYTES: tmsg('Metin belgelerinin toplamı en çok {max} KB olabilir.', { max: Math.round((o.max ?? 0) / 1000) }),
    IMAGE_PIXELS: tmsg('Fotoğraf çok büyük. Daha düşük çözünürlükle yeniden deneyin.'),
    IMAGE_SIDE: tmsg('Fotoğraf çok küçük; kısa kenarı en az {min} piksel olmalı.', { min: o.min ?? 0 }),
  };
  return new UnprocessableEntityException({ statusCode: 422, code: 'AI_FILE_LIMIT', limit, max: o.max ?? null, min: o.min ?? null, actual, message: messages[limit] });
}

export const unreadable = () =>
  new UnprocessableEntityException({ statusCode: 422, code: 'AI_FILE_UNREADABLE', message: 'Dosya okunamadı. Bozuk ya da şifreli olabilir; başka bir dosya deneyin.' });

const MAX_SIDE = 1568;

/** Aşamalı JPEG'de her tarama resmin tamamını yeniden dolaştırır; gerçek fotoğrafta en çok 10-20 tarama olur. */
const MAX_JPEG_SCANS = 100;

/**
 * JPEG'deki tarama (SOS) sayısı. Dosyayı bir kez, işaretten işarete okur ve
 * resim sonunda durur: başlıktaki küçük resim ve dosya sonuna eklenen video sayılmaz.
 */
export function jpegScans(bytes: Buffer): number {
  let scans = 0;
  let at = 2;
  while ((at = bytes.indexOf(0xff, at)) !== -1) {
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++];
    if (marker === undefined || marker === 0xd9) break;
    // Uzunluk taşımayanlar: kaçış baytı, yeniden başlatma ve çözücünün atladığı geçersiz işaretler.
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xda) scans++;
    if (at + 2 > bytes.length) break;
    at += Math.max(2, bytes.readUInt16BE(at));
  }
  return scans;
}

/** Resim çözme ve parola özeti aynı 4 iş parçacığını kullanır: fotoğraf en çok ikisini tutar, kalanı sıraya girer. */
const MAX_PHOTOS = 2;
let photos = 0;
const waiting: (() => void)[] = [];

export async function photoTurn<T>(work: () => Promise<T>): Promise<T> {
  if (photos < MAX_PHOTOS) photos++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await work();
  } finally {
    // Sıradaki varsa yer ona geçer, sayı değişmez.
    const next = waiting.shift();
    if (next) next();
    else photos--;
  }
}

/** Tek fotoğrafın çözülme süresi; asıl sınırlar piksel ve tarama sayısıdır. */
const PHOTO_TIMEOUT_SEC = 20;

/**
 * Fotoğraf: sınırlar önce başlıktan okunur, sonra resim çözülür, döndürülür,
 * küçültülür ve JPEG olarak yeniden yazılır (konum gibi EXIF bilgisi kalmaz).
 */
export async function preparePhoto(bytes: Buffer): Promise<Buffer> {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && jpegScans(bytes) > MAX_JPEG_SCANS) throw unreadable();
  return photoTurn(() => redrawPhoto(bytes));
}

async function redrawPhoto(bytes: Buffer): Promise<Buffer> {
  let width: number;
  let height: number;
  try {
    const m = await sharp(bytes, { limitInputPixels: false }).metadata();
    width = m.width ?? 0;
    height = m.height ?? 0;
  } catch {
    throw unreadable();
  }
  if (!width || !height) throw unreadable();
  if (width * height > IMAGE_MAX_PIXELS) throw fileLimit('IMAGE_PIXELS', width * height, { max: IMAGE_MAX_PIXELS });
  if (Math.min(width, height) < IMAGE_MIN_SIDE) throw fileLimit('IMAGE_SIDE', Math.min(width, height), { min: IMAGE_MIN_SIDE });
  try {
    return await sharp(bytes, { limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 88 })
      .timeout({ seconds: PHOTO_TIMEOUT_SEC })
      .toBuffer();
  } catch {
    throw unreadable();
  }
}

/** Bir PDF'in sıkıştırılmış nesne akışları toplamda en çok bu kadar açılır. */
const MAX_UNPACKED = 20 * 1024 * 1024;
/** Bir nesne akışındaki nesne sayısı ve başlık boyu; yazıcılar genelde 100-200 nesne koyar. */
const MAX_STREAM_OBJECTS = 10_000;
const MAX_STREAM_HEADER = 256 * 1024;

/** Adlardaki onaltılık kaçışların toplamı; gerçek dosyada en çok birkaç yüzdür. */
const MAX_ESCAPES = 100_000;
/** Okunan nesnelerin toplamı: çok sayıda küçük akış, tek akışın sınırını dolanıp sunucuyu oyalamasın. */
const MAX_OBJECTS = 100_000;
const ESCAPE = /#([0-9a-fA-F]{2})/g;

const PAGE = /\/Type\s{0,20}\/Page(?![A-Za-z0-9])/g;
const PAGES = /\/Type\s{0,20}\/Pages(?![A-Za-z0-9])/;
const COUNT = /\/Count\s{0,20}(\d{1,9})(?!\d)(?!\s{1,20}\d{1,9}\s{1,20}R)/g;

const direct = (dict: string, name: string): number | null => {
  const m = new RegExp(`/${name}\\s{0,20}(\\d{1,9})(?!\\d)(?!\\s{1,20}\\d{1,9}\\s{1,20}R)`).exec(dict);
  return m ? Number(m[1]) : null;
};

/** `indexOf`, ama aynı aranan için geriye dönmez: bozuk dosyada tarama karesel büyümez. */
function finder(text: string, needle: string) {
  let at = -2;
  return (from: number) => {
    if (at === -1 || at >= from) return at;
    return (at = text.indexOf(needle, from));
  };
}

/**
 * PDF'in sayfa sayısı, ek paket olmadan. Dosyadaki ve sıkıştırılmış nesne
 * akışlarındaki ayrı sayfa nesneleri sayılır; sayfa ağacının bildirdiği sayı
 * daha büyükse o alınır. Şifreli, bozuk ya da sayfası bulunamayan dosya
 * okunamaz sayılır. Kesin bütçe denetimi sağlayıcının birim sayımıdır.
 */
export function pdfPageCount(bytes: Buffer): number {
  const text = bytes.toString('latin1');
  const pages = new Set<string>();
  let declared = 0;
  let unpacked = 0;
  let escapes = 0;
  let objects = 0;

  const read = (id: string, raw: string) => {
    if (++objects > MAX_OBJECTS) throw unreadable();
    // Adlar onaltılık kaçışla yazılmış olabilir (/P#61ge).
    let body = raw;
    if (raw.includes('#')) {
      // Önce sayılır: `replace` bütün eşleşmeleri baştan toplar, dolu dosyada saniyeler sürer.
      for (const _ of raw.matchAll(ESCAPE)) if (++escapes > MAX_ESCAPES) throw unreadable();
      body = raw.replace(ESCAPE, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    }
    if (/\/Encrypt(?![A-Za-z0-9])/.test(body)) throw unreadable();
    let i = 0;
    for (const _ of body.matchAll(PAGE)) pages.add(`${id}:${i++}`);
    if (PAGES.test(body)) for (const m of body.matchAll(COUNT)) declared = Math.max(declared, Number(m[1]));
  };

  const readObjectStream = (dict: string, start: number, end: number) => {
    if (direct(dict, 'Predictor') !== null && direct(dict, 'Predictor')! > 1) throw unreadable();
    let data: Buffer;
    if (/\/Filter/.test(dict)) {
      if (!/\/Filter\s{0,20}\[?\s{0,20}\/(?:FlateDecode|Fl)\s{0,20}(?:\]|\/(?!\w{1,20}Decode)|>>)/.test(dict)) throw unreadable();
      try {
        data = inflateSync(bytes.subarray(start, end), { maxOutputLength: Math.max(1, MAX_UNPACKED - unpacked) });
      } catch {
        throw unreadable();
      }
    } else data = bytes.subarray(start, end);
    unpacked += data.length;
    if (unpacked > MAX_UNPACKED) throw unreadable();
    const n = direct(dict, 'N');
    const first = direct(dict, 'First');
    if (n === null || first === null || first > data.length || n > MAX_STREAM_OBJECTS || first > MAX_STREAM_HEADER) throw unreadable();
    const inner = data.toString('latin1', first);
    const heads = data.toString('latin1', 0, first).trim().split(/\s+/).map(Number);
    if (heads.length < n * 2 || heads.some((x) => !Number.isInteger(x))) throw unreadable();
    // Yerler artan sırada ve veri içinde olmalı (PDF kuralı): her bayt en çok bir kez okunur.
    const starts = Array.from({ length: n }, (_, i) => heads[i * 2 + 1]!);
    if (starts.some((from, i) => from < 0 || from >= inner.length || (i > 0 && from <= starts[i - 1]!))) throw unreadable();
    starts.forEach((from, i) => read(String(heads[i * 2]), inner.slice(from, starts[i + 1])));
  };

  const nextStream = finder(text, 'stream');
  const nextEndObj = finder(text, 'endobj');
  const nextEndStream = finder(text, 'endstream');
  const head = /(\d{1,10})\s{1,20}\d{1,5}\s{1,20}obj/g;
  let last = 0;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    // Nesneler arasında kalan kısım (trailer) da okunur; şifreleme orada yazar.
    read(`t${m.index}`, text.slice(last, m.index).replace(/\/Type/g, ' '));
    const start = head.lastIndex;
    const close = nextEndObj(start);
    let at = nextStream(start);
    // Metin içinde geçen "stream" sözcüğü akış başlangıcı değildir.
    while (at !== -1 && (close === -1 || at < close) && !(/^stream\r?\n/.test(text.slice(at, at + 8)) && />>\s{0,20}$/.test(text.slice(Math.max(start, at - 22), at)))) at = nextStream(at + 6);
    if (at !== -1 && (close === -1 || at < close)) {
      const dict = text.slice(start, at);
      const from = at + (text[at + 6] === '\r' ? 8 : 7);
      const length = direct(dict, 'Length');
      // Bildirilen uzunluk tutuyorsa o, tutmuyorsa ilk "endstream".
      const end = length !== null && /^\s{0,4}endstream/.test(text.slice(from + length, from + length + 14)) ? from + length : nextEndStream(from);
      if (end === -1) throw unreadable();
      read(m[1]!, dict);
      if (/\/Type\s{0,20}\/ObjStm(?![A-Za-z0-9])/.test(dict)) readObjectStream(dict, from, end);
      last = end;
    } else {
      if (close === -1) throw unreadable();
      read(m[1]!, text.slice(start, close));
      last = close;
    }
    head.lastIndex = last;
  }
  read('son', text.slice(last).replace(/\/Type/g, ' '));
  const count = Math.max(pages.size, declared);
  if (!pages.size || !count) throw unreadable();
  return count;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Metin belgesi: geçerli UTF-8, NUL taşımaz, boş değildir. */
function prepareText(bytes: Buffer): Buffer {
  let text: string;
  try {
    text = UTF8.decode(bytes).replace(/\r\n?/g, '\n').trim();
  } catch {
    throw unreadable();
  }
  if (!text || text.includes('\0')) throw unreadable();
  return Buffer.from(text, 'utf8');
}

/** Sağlayıcıya gidecek dosya; `pages` yalnız PDF'te. */
export interface ReadyFile { mimeType: string; bytes: Buffer; pages?: number; /** Aynı sorunun öteki dosyaları. */ more?: Omit<ReadyFile, 'more'>[] }

/** Sınırları denetler ve sağlayıcıya gidecek hâlini döner. */
export async function prepareFile(mimeType: string, bytes: Buffer): Promise<ReadyFile> {
  if (mimeType === TEXT) return { mimeType, bytes: prepareText(bytes) };
  if (mimeType !== PDF) return { mimeType: 'image/jpeg', bytes: await preparePhoto(bytes) };
  const pages = pdfPageCount(bytes);
  if (pages > PDF_MAX_PAGES) throw fileLimit('PDF_PAGES', pages, { max: PDF_MAX_PAGES });
  return { mimeType, bytes, pages };
}
