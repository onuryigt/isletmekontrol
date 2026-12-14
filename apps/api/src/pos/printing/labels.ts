/**
 * POS-6: ürün/raf etiketi PDF'i (saf mantık + pdfkit çizimi).
 *
 * - A4: 3 sütun × 8 satır (70 × 37,1 mm; kenar boşluğu yok, hazır etiket
 *   kâğıdı). 60×40 mm: sayfa başına bir etiket (etiket yazıcısı).
 * - Alanlar: ürün adı, fiyat, birim fiyat (tartılı üründe ₺/kg; Fiyat Etiketi
 *   Yönetmeliği), barkod (geçerli 13 haneli numara EAN-13, değilse Code 128)
 *   ve okunur barkod numarası.
 * - Barkod çubukları dikdörtgen olarak çizilir; yazı tipi Inter (Türkçe
 *   harfler ve ₺ gömülü).
 */
import { join } from 'node:path';

import PDFDocument from 'pdfkit';

import { fontDir } from '../../pdf/pdf';
import { tl } from './receipt-render';

export const LABEL_SIZES = ['A4', '60x40'] as const;
export type LabelSize = (typeof LABEL_SIZES)[number];

const MM = 72 / 25.4;
export const A4 = { width: 595.28, height: 841.89 };
export const A4_GRID = { cols: 3, rows: 8 };
export const LABEL_60x40 = { width: 60 * MM, height: 40 * MM };

export interface Slot {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Etiketlerin sayfa ve konumları (pt). A4'te soldan sağa, yukarıdan aşağı. */
export function labelSlots(size: LabelSize, count: number): Slot[] {
  const out: Slot[] = [];
  if (size === '60x40') {
    for (let i = 0; i < count; i++) out.push({ page: i, x: 0, y: 0, w: LABEL_60x40.width, h: LABEL_60x40.height });
    return out;
  }
  const w = A4.width / A4_GRID.cols;
  const h = A4.height / A4_GRID.rows;
  const per = A4_GRID.cols * A4_GRID.rows;
  for (let i = 0; i < count; i++) {
    const k = i % per;
    out.push({ page: Math.floor(i / per), x: (k % A4_GRID.cols) * w, y: Math.floor(k / A4_GRID.cols) * h, w, h });
  }
  return out;
}

export const pageCount = (size: LabelSize, count: number) => (count <= 0 ? 0 : size === '60x40' ? count : Math.ceil(count / (A4_GRID.cols * A4_GRID.rows)));

// ---------------------------------------------------------------------------
// Barkod
// ---------------------------------------------------------------------------

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_R = EAN_L.map((c) => [...c].map((b) => (b === '1' ? '0' : '1')).join(''));
const EAN_G = EAN_R.map((c) => [...c].reverse().join(''));
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function ean13Check(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

export const isEan13 = (code: string) => /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === Number(code[12]);

/** EAN-13 → 95 modül ('1' çubuk, '0' boşluk). */
export function encodeEan13(code: string): string {
  if (!isEan13(code)) throw new Error('Geçersiz EAN-13.');
  const d = [...code].map(Number);
  const parity = EAN_PARITY[d[0]];
  let s = '101';
  for (let i = 1; i <= 6; i++) s += parity[i - 1] === 'L' ? EAN_L[d[i]] : EAN_G[d[i]];
  s += '01010';
  for (let i = 7; i <= 12; i++) s += EAN_R[d[i]];
  return s + '101';
}

/** Code 128 çubuk/boşluk genişlikleri (0–105 değerler, 106 bitiş). */
export const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

export const isCode128B = (text: string) => text.length >= 1 && text.length <= 40 && /^[\x20-\x7e]+$/.test(text);

/** Code 128 (B kümesi: yazdırılabilir ASCII) → modüller (sessiz bölge hariç). */
export function encodeCode128(text: string): string {
  if (!isCode128B(text)) throw new Error('Code 128 için yazdırılabilir ASCII gerekir.');
  const values = [START_B, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  const check = values.reduce((a, v, i) => a + v * (i === 0 ? 1 : i), 0) % 103;
  let s = '';
  for (const v of [...values, check, STOP]) {
    const widths = CODE128_PATTERNS[v];
    for (let i = 0; i < widths.length; i++) s += (i % 2 ? '0' : '1').repeat(Number(widths[i]));
  }
  return s;
}

/** Barkod numarasının modülleri; basılamazsa `null`. */
export function barcodeModules(code: string | null | undefined): { kind: 'EAN13' | 'CODE128'; modules: string } | null {
  if (!code) return null;
  if (isEan13(code)) return { kind: 'EAN13', modules: encodeEan13(code) };
  if (isCode128B(code)) return { kind: 'CODE128', modules: encodeCode128(code) };
  return null;
}

/** Ardışık çubukları birleştirir: [başlangıç modülü, genişlik]. */
export function barRuns(modules: string): [number, number][] {
  const runs: [number, number][] = [];
  let i = 0;
  while (i < modules.length) {
    if (modules[i] === '1') {
      let j = i;
      while (j < modules.length && modules[j] === '1') j++;
      runs.push([i, j - i]);
      i = j;
    } else i++;
  }
  return runs;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export interface LabelItem {
  name: string;
  price: number;
  saleUnit: string;
  barcode: string | null;
  code: string | null;
}

export interface LabelFields {
  name: boolean;
  price: boolean;
  unitPrice: boolean;
  barcode: boolean;
}

export const DEFAULT_LABEL_FIELDS: LabelFields = { name: true, price: true, unitPrice: true, barcode: true };

/** Etiketler (her biri kopya sayısı kadar açılmış) → PDF. */
export function labelsPdf(items: LabelItem[], size: LabelSize, fields: LabelFields = DEFAULT_LABEL_FIELDS): Promise<Buffer> {
  const pageSize: [number, number] = size === '60x40' ? [LABEL_60x40.width, LABEL_60x40.height] : [A4.width, A4.height];
  const doc = new PDFDocument({ size: pageSize, margin: 0, autoFirstPage: false, compress: true, info: { Title: 'Ürün etiketleri', Creator: 'İşletme Kontrol', Producer: 'İşletme Kontrol' } });
  const dir = fontDir();
  doc.registerFont('R', join(dir, 'Inter-Regular.otf'));
  doc.registerFont('B', join(dir, 'Inter-SemiBold.otf'));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const slots = labelSlots(size, items.length);
  let page = -1;
  if (!items.length) doc.addPage();
  items.forEach((item, i) => {
    const s = slots[i];
    if (s.page !== page) {
      doc.addPage();
      page = s.page;
    }
    drawLabel(doc, item, s, fields, size);
  });
  doc.end();
  return done;
}

function drawLabel(doc: PDFKit.PDFDocument, item: LabelItem, s: Slot, f: LabelFields, size: LabelSize) {
  const pad = size === 'A4' ? 8 : 6;
  const x = s.x + pad;
  const w = s.w - pad * 2;
  let y = s.y + pad;
  const kg = item.saleUnit === 'KG';
  if (f.name) {
    doc.font('B').fontSize(9).fillColor('#000000');
    doc.text(item.name, x, y, { width: w, height: 22, ellipsis: true, lineGap: 0 });
    y += 24;
  }
  if (f.price) {
    doc.font('B').fontSize(18).text(`${tl(item.price)}${kg ? ' / kg' : ''}`, x, y, { width: w, lineBreak: false });
    y += 22;
  }
  if (f.unitPrice && kg) {
    doc.font('R').fontSize(7).text(`Birim fiyat: ${tl(item.price)} / kg`, x, y, { width: w, lineBreak: false });
    y += 10;
  }
  const bar = f.barcode ? barcodeModules(item.barcode) : null;
  if (bar && item.barcode) {
    const bottom = s.y + s.h - pad;
    const textH = 8;
    const barH = Math.max(10, Math.min(30, bottom - y - textH - 2));
    // Sessiz bölge: iki yanda 10 modül.
    const total = bar.modules.length + 20;
    const mw = Math.min(1.2, w / total);
    const left = x + (w - total * mw) / 2 + 10 * mw;
    doc.fillColor('#000000');
    for (const [start, len] of barRuns(bar.modules)) doc.rect(left + start * mw, y, len * mw, barH).fill();
    doc.font('R').fontSize(6.5).text(item.barcode, x, y + barH + 1, { width: w, align: 'center', lineBreak: false });
  } else if (item.code) {
    doc.font('R').fontSize(7).text(`Kod: ${item.code}`, x, y, { width: w, lineBreak: false });
  }
}
