/**
 * QR menü raporunun dosyası. Sayılar ekrana giden rapordan (`qrReport`) yazılır,
 * yeniden hesaplanmaz. Excel bütün tabloları ayrı sayfada taşır; CSV tek tablodur.
 */
import { BadRequestException } from '@nestjs/common';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { CsvColumn, toCsv } from '../../reports/csv';
import { buildXlsx, type XlsxSheet } from '../../timesheet/xlsx';
import type { qrReport } from './reports';

type Report = Awaited<ReturnType<typeof qrReport>>;
export const QR_REPORT_TABLES = ['products', 'categories', 'hours'] as const;
export type QrReportTable = (typeof QR_REPORT_TABLES)[number];
export const QR_REPORT_FORMATS = ['xlsx', 'csv'] as const;
export type QrReportFormat = (typeof QR_REPORT_FORMATS)[number];

const pct = (bp: number | null) => bp === null ? null : bp / 100;

function table(r: Report, key: QrReportTable, lang: Lang): { name: string; columns: CsvColumn<never>[]; rows: never[]; widths: number[] } {
  const T = (text: string) => t(lang, text);
  const make = <R>(name: string, rows: R[], columns: CsvColumn<R>[], widths: number[]) => ({ name: T(name), rows, columns, widths }) as never;
  if (key === 'categories') return make('Kategoriler', r.categories, [
    { header: T('Kategori'), value: c => c.name ?? T('Kategorisiz') }, { header: T('Ürün tıklaması'), value: c => c.clicks }, { header: T('Pay (%)'), value: c => pct(c.shareBp) },
  ], [28, 16, 10]);
  if (key === 'hours') return make('Saatler', r.hours, [
    { header: T('Saat'), value: h => String(h.hour).padStart(2, '0') + ':00' }, { header: T('Menü açılışı'), value: h => h.opens },
    { header: T('Ürün tıklaması'), value: h => h.clicks }, { header: T('Pay (%)'), value: h => pct(h.shareBp) }, { header: T('Açılışta masa doluluğu (%)'), value: h => pct(h.occupancyBp) },
  ], [8, 16, 16, 10, 28]);
  return make('Ürünler', r.products, [
    { header: T('Ürün'), value: p => p.name }, { header: T('Kategori'), value: p => p.category ?? T('Kategorisiz') }, { header: T('Ürün tıklaması'), value: p => p.clicks },
    { header: T('Bakan misafir'), value: p => p.views }, { header: T('Alan misafir'), value: p => p.bought }, { header: T('Bakıp almayan (%)'), value: p => pct(p.missedBp) },
  ], [32, 24, 16, 16, 16, 20]);
}

/** `table` verilmezse Excel hepsini yazar; CSV'de ürünler seçilir. */
export function qrReportFile(r: Report, lang: Lang, format: string = 'xlsx', only?: string) {
  if (!(QR_REPORT_FORMATS as readonly string[]).includes(format)) throw new BadRequestException('Biçim xlsx ya da csv olmalı.');
  if (only !== undefined && !(QR_REPORT_TABLES as readonly string[]).includes(only)) throw new BadRequestException('Tablo products, categories ya da hours olmalı.');
  const name = `qr_menu_${only ? only + '_' : ''}${r.range.from}_${r.range.to}.${format}`;
  if (format === 'csv') {
    const one = table(r, (only ?? 'products') as QrReportTable, lang);
    return { filename: only ? name : name.replace('qr_menu_', 'qr_menu_products_'), mime: 'text/csv; charset=utf-8', body: Buffer.from(toCsv(one.columns, one.rows), 'utf8') };
  }
  const T = (text: string) => t(lang, text);
  const summary: XlsxSheet = { name: T('Özet'), widths: [28, 40], rows: [
    [T('Dönem'), `${r.range.from} – ${r.range.to}`],
    ...(r.menu ? [[T('Menü'), r.menuName ?? T('Ana menü')]] : []),
    ...(r.items.length ? [[T('Seçilen ürün'), r.items.length]] : []),
    [T('Menü açılışı'), r.totals.opens], [T('Ürün tıklaması'), r.totals.clicks], [T('Farklı oturum'), r.totals.sessions],
  ] };
  const sheets = (only ? [only as QrReportTable] : [...QR_REPORT_TABLES]).map((key): XlsxSheet => {
    const one = table(r, key, lang);
    return { name: one.name, widths: one.widths, rows: [one.columns.map(c => c.header), ...one.rows.map(row => one.columns.map(c => c.value(row) as string | number | null))] };
  });
  return { filename: name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([summary, ...sheets]) };
}
