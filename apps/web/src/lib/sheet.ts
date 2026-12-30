import { t as translate } from '../i18n';
import { UserError } from './userError';
/**
 * Kasa programlarının dışa aktardığı satış dosyalarını tarayıcıda okur:
 * CSV/TXT (noktalı virgül, virgül ya da sekme ayraçlı; UTF-8 ya da
 * Türkçe Windows kodlaması) ve Excel (.xlsx). Dosya sunucuya gönderilmez;
 * yalnızca okunan tablo (başlık + satırlar) gönderilir.
 *
 * Excel'deki sayılar sayı olarak kalır (tarih hücreleri Excel seri günü
 * olarak gider; sunucu bunu tarihe çevirir).
 */

export type Cell = string | number | null;
export type Table = Cell[][];

export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export class SheetError extends UserError {}

// ---------------------------------------------------------------------------
// Metin ve CSV
// ---------------------------------------------------------------------------

/** UTF-8 dener; geçersizse Türkçe Windows kodlaması (1254). BOM atılır. */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1254').decode(bytes);
  }
}

/** İlk satırlarda en çok geçen ayraç (tırnak içi sayılmaz). */
export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n');
  let best = ',';
  let bestCount = -1;
  for (const d of [';', '\t', ',', '|']) {
    let count = 0;
    let quoted = false;
    for (const ch of sample) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === d) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180 CSV: tırnaklı alanlar, alan içinde satır sonu, "" kaçışı. */
type SourceRows = { lines: number[] };
export function parseCsv(text: string, delimiter = detectDelimiter(text), source?: SourceRows): Table {
  const rows: Table = [];
  let row: Cell[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  let line = 1;
  let start = 1;
  let closed = false;
  const endField = () => {
    closed = false;
    if (source && row.length >= 200) throw new SheetError(translate('Satır {satir} · En fazla 200 sütun yükleyebilirsiniz.', { satir: start }));
    row.push(field.trim() === '' ? null : field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c !== null)) {
      rows.push(row);
      source?.lines.push(start);
    }
    row = [];
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\r' || (ch === '\n' && text[i - 1] !== '\r')) line++;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else { quoted = false; closed = true; }
      } else field += ch;
    } else if (ch === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (ch === delimiter) endField();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      start = line;
    } else if (source && (ch === '"' || (closed && ch.trim()))) {
      throw new SheetError(translate('Satır {satir} · CSV alanındaki çift tırnakları kontrol edin.', { satir: start }));
    } else field += ch;
    i++;
  }
  if (source && quoted) throw new SheetError(translate('Satır {satir} · CSV alanının kapanış tırnağı eksik.', { satir: start }));
  if (field !== '' || row.length) endRow();
  return rows;
}

// ---------------------------------------------------------------------------
// ZIP (yalnızca okuma) ve XLSX
// ---------------------------------------------------------------------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new SheetError(translate('Bu tarayıcı Excel dosyasını açamıyor. Dosyayı CSV olarak kaydedip yükleyin.'));
  const stream = new Response(data as BodyInit).body!.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** ZIP arşivindeki dosyalar (ad → içerik okuyucu). */
export function zipEntries(buf: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SheetError(translate('Dosya bir Excel (.xlsx) dosyası değil ya da bozuk.'));
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const out = new Map<string, () => Promise<Uint8Array>>();
  const utf8 = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new SheetError(translate('Excel dosyası okunamadı.'));
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    out.set(name, async () => {
      const lNameLen = view.getUint16(local + 26, true);
      const lExtraLen = view.getUint16(local + 28, true);
      const start = local + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new SheetError(translate('Excel dosyası desteklenmeyen biçimde sıkıştırılmış.'));
    });
  }
  return out;
}

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new SheetError(translate('Excel dosyası okunamadı.'));
  return doc;
}

/** Ad alanından bağımsız eleman listesi. */
function tags(node: Document | Element, name: string): Element[] {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function textOf(el: Element): string {
  // <si><t>..</t></si> ya da zengin metin <si><r><t>..</t></r>...</si>
  return tags(el, 't')
    .map((t) => t.textContent ?? '')
    .join('');
}

/** XLSX'in bir sayfasını (varsayılan: ilk) tabloya çevirir. `visible`: dosyadaki gizli olmayan sayfaların sıraları. */
export async function readXlsx(buf: Uint8Array, source?: SourceRows, index = 0): Promise<{ table: Table; sheetName: string; visible: number[] }> {
  const files = zipEntries(buf);
  const read = async (path: string) => {
    const f = files.get(path);
    return f ? new TextDecoder().decode(await f()) : null;
  };
  const wbText = await read('xl/workbook.xml');
  if (!wbText) throw new SheetError(translate('Dosya bir Excel (.xlsx) dosyası değil.'));
  const wb = xml(wbText);
  const sheets = tags(wb, 'sheet');
  const visible = sheets.flatMap((s, i) => (/hidden/i.test(s.getAttribute('state') ?? '') ? [] : [i]));
  const sheet = sheets[index];
  if (!sheet) throw new SheetError(translate('Excel dosyasında sayfa yok.'));
  const sheetName = sheet.getAttribute('name') ?? 'Sayfa1';
  const rid = sheet.getAttribute('r:id') ?? sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  let target = 'worksheets/sheet1.xml';
  const relsText = await read('xl/_rels/workbook.xml.rels');
  if (relsText && rid) {
    const rel = tags(xml(relsText), 'Relationship').find((r) => r.getAttribute('Id') === rid);
    if (rel?.getAttribute('Target')) target = rel.getAttribute('Target')!;
  }
  const sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const sheetText = await read(sheetPath);
  if (!sheetText) throw new SheetError(translate('Excel sayfası okunamadı.'));
  const sstText = await read('xl/sharedStrings.xml');
  const shared = sstText ? tags(xml(sstText), 'si').map(textOf) : [];

  const table: Table = [];
  let rowNumber = 0;
  for (const rowEl of tags(xml(sheetText), 'row')) {
    rowNumber = Number(rowEl.getAttribute('r')) || rowNumber + 1;
    const r: Cell[] = [];
    let next = 0;
    for (const c of tags(rowEl, 'c')) {
      const ref = c.getAttribute('r');
      const col = ref ? colIndex(ref) : next;
      next = col + 1;
      if (source && col >= 200) throw new SheetError(translate('Satır {satir} · En fazla 200 sütun yükleyebilirsiniz.', { satir: rowNumber }));
      if (col > 200) continue;
      const type = c.getAttribute('t');
      const v = tags(c, 'v')[0]?.textContent ?? null;
      let value: Cell = null;
      if (type === 's') value = v === null ? null : (shared[Number(v)] ?? null);
      else if (type === 'inlineStr') value = textOf(c);
      else if (type === 'str') value = v;
      else if (type === 'b') value = v === '1' ? translate('DOĞRU') : translate('YANLIŞ');
      else if (type === 'e') value = null;
      else if (v !== null && v !== '') {
        const n = Number(v);
        value = Number.isFinite(n) ? n : v;
      }
      if (typeof value === 'string' && value.trim() === '') value = null;
      while (r.length < col) r.push(null);
      r[col] = value;
    }
    if (r.some((x) => x !== null)) {
      table.push(r);
      source?.lines.push(rowNumber);
    }
  }
  return { table, sheetName, visible };
}

type FileLike = { name: string; size: number; arrayBuffer?: () => Promise<ArrayBuffer> };

/** Dosyanın baytları; arrayBuffer olmayan eski tarayıcılarda FileReader ile. */
function fileBytes(file: FileLike): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(new SheetError(translate('Dosya okunamadı.')));
    r.readAsArrayBuffer(file as unknown as Blob);
  });
}

/** Keep physical row numbers and avoid silent cell truncation in customer files. */
export async function readCustomerFile(file: FileLike) {
  if (file.size > MAX_FILE_BYTES) throw new SheetError(translate('Müşteri dosyası 15 MB’tan büyük. Dosyayı bölerek tekrar deneyin.'));
  const bytes = new Uint8Array(await fileBytes(file));
  const source: SourceRows = { lines: [] };
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { table } = await readXlsx(bytes, source);
    return { table, lines: source.lines };
  }
  if (!file.name.toLowerCase().endsWith('.csv')) throw new SheetError(translate('CSV veya Excel (.xlsx) dosyası seçin.'));
  const text = decodeText(bytes);
  const header = text.trimStart().split(/[\r\n]/, 1)[0];
  const table = parseCsv(text, detectDelimiter(header), source);
  const wrong = table.findIndex(row => row.length !== table[0].length);
  if (wrong >= 0) throw new SheetError(translate('Satır {satir} · Sütun sayısı başlıkla uyuşmuyor. Ayraç içeren alanları çift tırnak içine alın.', { satir: source.lines[wrong] }));
  return { table, lines: source.lines };
}

/** Dosyayı türüne göre okur. `source` verilirse her satırın dosyadaki sırası yazılır (boş satırlar atlandığı için gerekir). */
export async function readSheetFile(file: FileLike, purpose?: 'price', source?: SourceRows): Promise<Table> {
  if (purpose === 'price') {
    if (file.size > 25 * 1024 * 1024) throw new SheetError(translate('Fiyat dosyası en çok 25 MB olabilir.'));
  } else if (file.size > MAX_FILE_BYTES) throw new SheetError(translate('Dosya 15 MB’tan büyük. Daha kısa bir tarih aralığıyla dışa aktarın.'));
  const bytes = new Uint8Array(await fileBytes(file));
  const lower = file.name.toLowerCase();
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (lower.endsWith('.xls') && !isZip) throw new SheetError(translate('Eski Excel biçimi (.xls) okunamıyor. Dosyayı Excel’de .xlsx ya da CSV olarak kaydedip yükleyin.'));
  const text = isZip ? '' : decodeText(bytes);
  const table = isZip ? (await readXlsx(bytes, source)).table : parseCsv(text, detectDelimiter(text), source);
  return trimTable(table, source);
}

/** Başlıktan önceki boş/başlık dışı satırları atar, sağdaki boş sütunları kırpar. */
export function trimTable(table: Table, source?: SourceRows): Table {
  // Başlık: en az iki dolu hücresi olan ilk satır (bazı kasalar üstte rapor başlığı yazar).
  const start = table.findIndex((r) => r.filter((c) => c !== null && String(c).trim() !== '').length >= 2);
  const rows = start < 0 ? [] : table.slice(start);
  source?.lines.splice(0, start < 0 ? source.lines.length : start);
  const width = rows.length ? Math.max(...rows[0].map((c, i) => (c === null ? 0 : i + 1))) : 0;
  return rows.map((r) => {
    const out = r.slice(0, width).map((c) => (typeof c === 'string' ? c.slice(0, 500) : c));
    while (out.length < width) out.push(null);
    return out;
  });
}

// ---------------------------------------------------------------------------
// Sütun tahmini
// ---------------------------------------------------------------------------

export type MappingField =
  | 'externalId'
  | 'date'
  | 'time'
  | 'branch'
  | 'total'
  | 'discount'
  | 'tax'
  | 'payment'
  | 'status'
  | 'type'
  | 'itemName'
  | 'category'
  | 'productCode'
  | 'quantity'
  | 'unitPrice'
  | 'lineTotal';

export interface SalesMapping {
  rowMode: 'RECEIPT' | 'ITEM';
  columns: Partial<Record<MappingField, string>>;
  dateOrder: 'DMY' | 'MDY' | 'YMD';
  decimalSeparator: ',' | '.';
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/[ıi̇]/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Alan → başlıkta aranacak kelimeler (sırayla; ilk eşleşen kazanır). */
const GUESS: [MappingField, RegExp][] = [
  ['externalId', /^(fis|fis no|fis numarasi|adisyon|adisyon no|belge no|receipt|receipt no|ticket|order id|siparis no|islem no|check no)$|(fis|adisyon|belge|siparis) ?(no|numara)/],
  ['date', /^(tarih|islem tarihi|satis tarihi|fis tarihi|date|tarih saat|datetime|zaman)$|tarih/],
  ['time', /^(saat|islem saati|time|fis saati)$/],
  ['branch', /^(sube|magaza|store|branch|lokasyon|subeadi|sube adi)$/],
  ['itemName', /^(urun|urun adi|stok adi|malzeme|aciklama|item|product|menu|urun ismi)$|urun ad/],
  ['category', /^(kategori|grup|urun grubu|category|ana grup|reyon)$/],
  ['productCode', /^(urun kodu|stok kodu|barkod|kod|sku|plu|product code)$/],
  ['quantity', /^(adet|miktar|qty|quantity|mik)$/],
  ['unitPrice', /^(birim fiyat|fiyat|price|unit price|b fiyat)$/],
  ['lineTotal', /^(satir tutari|tutar|satir toplam|line total|net tutar)$/],
  ['total', /^(toplam|fis toplami|genel toplam|tutar|total|net toplam|odenen|toplam tutar)$/],
  ['discount', /^(indirim|iskonto|discount)$/],
  ['tax', /^(kdv|vergi|tax|kdv tutari)$/],
  ['payment', /^(odeme|odeme tipi|odeme turu|odeme sekli|payment|tahsilat tipi)$|odeme/],
  ['status', /^(durum|status|iptal)$/],
  ['type', /^(tur|tip|islem turu|islem tipi|fis turu|type)$/],
];

/** Başlıklara bakarak eşleme önerir. Ürün sütunu varsa ürün satırlı düzen seçilir. */
export function guessMapping(headers: string[]): SalesMapping {
  const used = new Set<number>();
  const columns: Partial<Record<MappingField, string>> = {};
  const keys = headers.map((h) => norm(h ?? ''));
  const hasItem = keys.some((k) => GUESS.find(([f]) => f === 'itemName')![1].test(k));
  for (const [field, re] of GUESS) {
    if (!hasItem && ['itemName', 'category', 'productCode', 'quantity', 'unitPrice', 'lineTotal'].includes(field)) continue;
    const i = keys.findIndex((k, idx) => !used.has(idx) && k !== '' && re.test(k));
    if (i >= 0) {
      columns[field] = headers[i];
      used.add(i);
    }
  }
  return { rowMode: hasItem ? 'ITEM' : 'RECEIPT', columns, dateOrder: 'DMY', decimalSeparator: ',' };
}

/** Örnek değerlere bakarak ondalık ayıracı tahmin eder ("12.50" → nokta). */
export function guessDecimal(values: Cell[]): ',' | '.' {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    if (/\d,\d{1,2}$/.test(v.trim())) comma++;
    else if (/\d\.\d{1,2}$/.test(v.trim())) dot++;
  }
  return dot > comma ? '.' : ',';
}
