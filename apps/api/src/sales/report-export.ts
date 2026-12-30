/**
 * Satış raporunun dosyaları: CSV, Excel ve PDF. Üçü de aynı sütunları, aynı
 * satırları ve aynı toplam satırını yazar; yalnız biçim değişir. Veritabanına
 * dokunmaz.
 */
import { BadRequestException } from '@nestjs/common';

import { t, translateText, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { hasArabic, PDF_MIME, pdfDate, type PdfColumn, PdfReport } from '../pdf/pdf';
import { type CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, type XlsxCell, type XlsxSheet } from '../timesheet/xlsx';
import { moneyUnit } from './currency';
import type { ReportFormat } from './dto';
import { FIXED_VALUES, fixedValue, rateLabel } from './report-screen';
import type { Col, ColKind, ReportResult, Row } from './sales-depth.service';
import { type AppliedUnits, unitNotes } from './report-units';

/** PDF okunmak içindir; daha uzun liste CSV ya da Excel ister (çizim sunucuyu bekletir). */
export const PDF_MAX_ROWS = 2000;
export const PDF_MAX_CELLS = 20_000;
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface ExportInput {
  title: string;
  /** Raporun sonucu; sütunlar seçilenlerdir. */
  res: ReportResult;
  /** Seçimden önceki ilk sütun: toplam satırının adı oraya yazılır. */
  labelKey: string;
  /** Kayıtlı seçimde olup bu dönemde çıkmayan sütunlar. */
  absent: string[];
  units: AppliedUnits;
  currency: string | null;
  lang: Lang;
  /** Hazır Excel sayfaları (gün başına). */
  sheets?: XlsxSheet[];
  /** Ana sayfanın ardına eklenen, aynı biçimle yazılan sayfalar (şube başına). */
  extra?: { name: string; columns: Col[]; rows: Row[]; totals: Row }[];
  now: Date;
  timeZone: string;
}

/** Hücresi rapor diline çevrilen sütunlar; kalan metinler kayıttaki gibidir. */
const TRANSLATED = new Set(['costStatus', 'compare']);
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

const cellKind = (col: Col, row: Row): ColKind => (col.kind === 'rowkind' ? (row._kind as ColKind) : col.kind);

function cell(col: Col, row: Row, lang: Lang): string | number | null {
  const v = row[col.key];
  if (v === null && row.commissionMissing && (col.key === 'commission' || col.key === 'after')) return t(lang, 'Oran girilmedi');
  if (v === null || v === undefined) return null;
  const kind = cellKind(col, row);
  if (kind === 'money') return typeof v === 'string' ? v : Math.round(num(v)) / 100;
  if (kind === 'bool') return typeof v === 'string' ? v : v ? t(lang, 'Evet') : t(lang, 'Hayır');
  if (typeof v === 'number') return v;
  if (FIXED_VALUES.has(col.key)) return fixedValue(lang, String(v)) ?? String(v);
  return TRANSLATED.has(col.key) ? translateText(lang, String(v)) : String(v);
}

/** Sütun adları ekrandaki Türkçe etiketlerdir; dosyada istek diline çevrilir. */
function header(col: Col, currency: string | null, lang: Lang): string {
  const label = rateLabel(lang, col.label) ?? translateText(lang, col.label);
  if (col.kind === 'money') return `${label} (${moneyUnit(currency)})`;
  if (col.kind === 'percent') return `${label} (%)`;
  return col.kind === 'minutes' ? t(lang, '{etiket} (dk)', { etiket: label }) : label;
}

/** Toplam satırı: adı ilk sütuna, o seçilmediyse boş kalan bir metin sütununa yazılır; bir tutarın üstüne yazılmaz. */
function totalRow(columns: Col[], totals: Row, labelKey: string, name: string): Row {
  const at = columns.find((c) => c.key === labelKey) ?? columns.find((c) => c.kind === 'text' && (totals[c.key] === null || totals[c.key] === undefined));
  return at ? { ...totals, [at.key]: name } : totals;
}

function footers(i: ExportInput): string[] {
  const { res, lang } = i;
  return [
    // Kapatma turu (37): ortalamanın tabanı ve hariç tutulanlar dışa aktarımda da yazılır.
    ...(res.basis ? [translateText(lang, res.basis)] : []),
    ...(res.costInfo ? [translateText(lang, res.costInfo.text)] : []),
    ...(res.averageExcluded?.length ? [t(lang, 'Ortalamadan hariç: {liste}', { liste: res.averageExcluded.join(', ') })] : []),
    ...unitNotes(i.units, lang),
    ...(i.absent.length ? [t(lang, 'Bu dönemde karşılığı olmayan sütunlar yazılmadı: {liste}', { liste: i.absent.join(', ') })] : []),
  ];
}

export async function renderReport(i: ExportInput, format: ReportFormat): Promise<{ ext: ReportFormat; mime: string; body: Buffer | string; sheets?: number }> {
  const { res, lang, currency } = i;
  const totalName = i.units.excluded.length ? t(lang, 'Toplam (çıkarılan şubeler hariç)') : t(lang, 'Toplam');
  const total = res.totals ? totalRow(res.columns, res.totals, i.labelKey, totalName) : null;
  const notes = footers(i);
  if (format === 'pdf') return { ext: 'pdf', mime: PDF_MIME, body: await renderPdf(i, total, notes) };

  const first = res.columns[0].key;
  const note = (text: string): Row => ({ _note: text });
  const rows: Row[] = [...res.rows, ...(total ? [total] : []), ...(notes.length ? [{}, ...notes.map(note)] : [])];
  // Not satırı ilk sütunun türünden bağımsız yazıdır.
  const value = (col: Col, row: Row) => ('_note' in row ? (col.key === first ? String(row._note) : null) : cell(col, row, lang));
  if (format === 'csv') {
    const columns: CsvColumn<Row>[] = res.columns.map((col) => ({ header: header(col, currency, lang), value: (r: Row) => value(col, r) }));
    return { ext: 'csv', mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows) };
  }
  const main: XlsxSheet = { name: translateText(lang, i.title), rows: [res.columns.map((c) => header(c, currency, lang)), ...rows.map((r) => res.columns.map((c): XlsxCell => value(c, r)))] };
  const extra = (i.extra ?? []).map((s): XlsxSheet => ({
    name: s.name,
    rows: [s.columns.map((c) => header(c, currency, lang)), ...[...s.rows, totalRow(s.columns, s.totals, 'day', t(lang, 'Toplam'))].map((r) => s.columns.map((c) => cell(c, r, lang)))],
  }));
  // Gün başına sayfalarda da eksik şube yazıyla belirtilir.
  const units = unitNotes(i.units, lang);
  const sheets = i.sheets?.map((sheet) => (units.length ? { ...sheet, rows: [...sheet.rows, [], ...units.map((n) => [n])] } : sheet)) ?? [main, ...extra];
  return { ext: 'xlsx', mime: XLSX_MIME, body: buildXlsx(sheets), sheets: sheets.length };
}

const FONT = 7;
/** Hücre kenar boşluğu ve ölçüm payı. */
const PAD = 8;
const MAX_TEXT = 150;
/** Açıklama cümlesi kesilirse anlamı gider. */
const MAX_SENTENCE = 400;
/** Bundan uzun metin en dar harflerle bile sütuna sığmaz; tamamını ölçmek satır başına çok süre alır. */
const MAX_CHARS = 200;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

async function renderPdf(i: ExportInput, total: Row | null, notes: string[]): Promise<Buffer> {
  const { res, lang, currency } = i;
  if (res.rows.length > PDF_MAX_ROWS || res.rows.length * res.columns.length > PDF_MAX_CELLS)
    throw new BadRequestException(tmsg('Bu rapor PDF için çok uzun ({n} satır). Süzgeçleri daraltın, daha az sütun seçin ya da CSV veya Excel indirin.', { n: res.rows.length }));
  const locale = lang === 'tr' ? 'tr-TR' : `${lang}-u-nu-latn`;
  const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const text = (col: Col, row: Row): string => {
    const v = cell(col, row, lang);
    if (v === null) return '';
    return typeof v === 'number' ? (cellKind(col, row) === 'money' ? money : plain).format(v) : cut(v.replace(/\s+/g, ' '), TRANSLATED.has(col.key) ? MAX_CHARS * 3 : MAX_CHARS);
  };
  const lines = [...res.rows, ...(total ? [total] : [])].map((row) => res.columns.map((col) => text(col, row)));
  const heads = res.columns.map((c) => header(c, currency, lang));
  const title = translateText(lang, i.title);
  const pdf = new PdfReport({
    title,
    subtitle: res.range ? `${pdfDate(res.range.fromDay, true, lang)} – ${pdfDate(res.range.toDay, true, lang)}` : undefined,
    landscape: true,
    generatedAt: i.now,
    timeZone: i.timeZone,
    lang,
    arabic: [title, ...heads, ...notes].some(hasArabic) || lines.some((l) => l.some(hasArabic)),
  });

  // Genişlik en uzun hücreye göredir; sığmayan sütunlar alttaki tabloya geçer, hiçbiri atılmaz.
  const measure = (s: string, bold = false) => pdf.doc.font(bold ? 'B' : 'R').fontSize(FONT).widthOfString(s);
  const isText = (c: Col) => c.kind === 'text' || c.kind === 'bool';
  const widths = res.columns.map((c, n) => {
    const longest = lines.reduce((a, l) => (l[n].length > a.length ? l[n] : a), '');
    // Rakamlar eşit genişlikte değildir; en genişiyle ölçülür ki tutar kesilmesin.
    const body = isText(c) ? Math.min(measure(longest, true) * 1.06, TRANSLATED.has(c.key) ? MAX_SENTENCE : MAX_TEXT) : measure(longest.replace(/\d/g, '0'), true) * 1.06;
    return Math.max(24, Math.min(measure(heads[n], true), MAX_TEXT), body) + PAD;
  });
  const numbers = 30;
  const blocks: number[][] = [];
  let used = 0;
  res.columns.forEach((_, n) => {
    if (!blocks.length || used + widths[n] > pdf.width) {
      // İlk sütun ve satır numarası her tabloda yinelenir.
      blocks.push(blocks.length ? [0] : []);
      used = blocks.length > 1 ? numbers + widths[0] : numbers;
    }
    blocks[blocks.length - 1].push(n);
    used += widths[n];
  });
  const table = lines.map((cells, n) => ({ n, cells }));
  const body = total ? table.slice(0, -1) : table;
  const last = total ? lines[lines.length - 1] : null;
  for (const block of blocks) {
    const cols: PdfColumn<(typeof table)[number]>[] = block.map((n) => ({ header: heads[n], width: widths[n], align: isText(res.columns[n]) || n === 0 ? 'left' : 'right', value: (r) => r.cells[n] }));
    const split = blocks.length > 1;
    await pdf.tableInTurns(split ? [{ header: '#', width: numbers, align: 'right', value: (r) => String(r.n + 1) }, ...cols] : cols, body, { fontSize: FONT, totals: last ? [...(split ? [''] : []), ...block.map((n) => last[n])] : undefined });
  }
  for (const n of notes) pdf.paragraph(n);
  return pdf.toBuffer();
}
