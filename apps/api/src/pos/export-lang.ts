/**
 * Satış ekranı dışa aktarımlarının dili: CSV/XLSX sütun başlıkları, sayfa adı
 * ve toplam satırındaki sabit metinler istek dilinde yazılır (anahtar Türkçe
 * metindir). Türkçe istekte `tableFile` olduğu gibi çağrılır: dosya bayt bayt
 * aynıdır. Dosya adı değişmez.
 */
import { tableFile, type LedgerFile } from '../finance/ledger-common';
import type { CsvColumn } from '../reports/csv';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';

export function localizedTableFile<T>(
  lang: Lang,
  format: 'csv' | 'xlsx' | undefined,
  base: string,
  sheet: string,
  columns: (CsvColumn<T> & { width?: number })[],
  rows: T[],
  meta: Record<string, unknown>,
  footer?: (string | number | null)[],
): LedgerFile {
  if (lang === 'tr') return tableFile(format, base, sheet, columns, rows, meta, footer);
  return tableFile(
    format,
    base,
    t(lang, sheet),
    columns.map((c) => ({ ...c, header: t(lang, c.header) })),
    rows,
    meta,
    footer?.map((v) => (typeof v === 'string' && v ? t(lang, v) : v)),
  );
}

/** Sütun başlıklarını istek diline çevirir (Türkçede aynı dizi döner). */
export function localizedColumns<C extends { header: string }>(lang: Lang, columns: C[]): C[] {
  return lang === 'tr' ? columns : columns.map((c) => ({ ...c, header: t(lang, c.header) }));
}
