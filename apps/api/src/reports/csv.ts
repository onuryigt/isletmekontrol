/**
 * CSV üretimi (saf mantık). Türkçe Excel'in doğrudan açabilmesi için:
 * UTF-8 BOM, alan ayırıcı noktalı virgül, satır sonu CRLF. Ondalık sayılar
 * virgülle yazılır.
 *
 * Formül enjeksiyonu: `=`, `+`, `-`, `@`, sekme veya satır başıyla başlayan
 * metinlerin önüne tek tırnak eklenir; Excel hücreyi formül olarak çalıştırmaz.
 */
export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined | Date;
}

const DANGEROUS = /^[=+\-@\t\r]/;

export function csvCell(v: string | number | boolean | null | undefined | Date): string {
  if (v === null || v === undefined) return '';
  let s: string;
  if (typeof v === 'number') s = Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',');
  else if (typeof v === 'boolean') s = v ? 'Evet' : 'Hayır';
  else if (v instanceof Date) s = v.toISOString();
  else {
    s = v;
    if (DANGEROUS.test(s)) s = `'${s}`;
  }
  if (/[;"\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(';')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(c.value(r))).join(';'));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
