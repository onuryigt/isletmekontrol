/**
 * Ortak dışa aktarma (51. aşama, docs/ortak-desenler.md): ekrandaki tabloyu
 * Excel (.xlsx), CSV ya da yazdırılabilir sayfa (PDF olarak kaydet) olarak
 * verir. Ek kütüphane yok: .xlsx küçük bir ZIP içindeki XML dosyalarıdır
 * (sunucudaki timesheet/xlsx.ts ile aynı yaklaşım). Dosya tarayıcıda
 * oluşur; sunucuya ek istek gitmez.
 *
 * Formül yazılmaz: "=" ile başlayan metin Excel'de formül olarak çalışmaz,
 * CSV'de başına tek tırnak eklenir (CSV enjeksiyonu).
 */
import { currentLocale, t as translate } from '../../i18n';

export type ExportCell = string | number | null | undefined;

export interface ExportColumn<T> {
  /** Başlık satırındaki ad. */
  header: string;
  /** Hücre değeri: sayı sayı olarak kalır (Excel'de toplanabilsin). */
  value: (row: T) => ExportCell;
  /** Excel sütun genişliği (karakter). */
  width?: number;
}

export interface ExportTable {
  /** Dosya adı (uzantısız) ve sayfa başlığı. */
  title: string;
  /** Başlık altında kısa açıklama (süzgeçler, dönem). */
  subtitle?: string;
  headers: string[];
  rows: ExportCell[][];
  widths?: number[];
}

export function toExportTable<T>(title: string, columns: ExportColumn<T>[], rows: T[], subtitle?: string): ExportTable {
  return {
    title,
    subtitle,
    headers: columns.map((c) => c.header),
    rows: rows.map((r) => columns.map((c) => c.value(r))),
    widths: columns.map((c) => c.width ?? Math.min(48, Math.max(10, c.header.length + 2))),
  };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function csvCell(v: ExportCell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Excel'in Türkçe ayarında doğrudan açılan CSV: UTF-8 BOM ve noktalı virgül. */
export function buildCsv(t: ExportTable): string {
  return '﻿' + [t.headers, ...t.rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
}

// ---------------------------------------------------------------------------
// XLSX (stored ZIP)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const dosDate = ((2000 - 1980) << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, 0, true);
    central.setUint16(14, dosDate, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, f.data.length, true);
    central.setUint32(24, f.data.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of all) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
const esc = (s: string) => s.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function columnName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const sheetName = (name: string) => name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sayfa';

function sheetXml(t: ExportTable): string {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'];
  out.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
  if (t.widths?.length) out.push(`<cols>${t.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`);
  out.push('<sheetData>');
  [t.headers, ...t.rows].forEach((row, r) => {
    const cells = row
      .map((v, c) => {
        if (v === null || v === undefined || v === '') return '';
        const ref = `${columnName(c)}${r + 1}`;
        const style = r === 0 ? ' s="1"' : '';
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
        return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
      })
      .join('');
    out.push(`<row r="${r + 1}">${cells}</row>`);
  });
  out.push('</sheetData></worksheet>');
  return out.join('');
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>';

export function buildXlsx(t: ExportTable): Uint8Array {
  const enc = new TextEncoder();
  const files = [
    {
      name: '[Content_Types].xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${esc(sheetName(t.title))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    },
    { name: 'xl/styles.xml', xml: STYLES },
    { name: 'xl/worksheets/sheet1.xml', xml: sheetXml(t) },
  ];
  return zipStored(files.map((f) => ({ name: f.name, data: enc.encode(f.xml) })));
}

// ---------------------------------------------------------------------------
// Yazdırılabilir sayfa (PDF olarak kaydet)
// ---------------------------------------------------------------------------

/** Tarayıcının yazdırma penceresi için sade tablo sayfası (renksiz, sistem yazı tipi). */
export function printHtml(t: ExportTable, printedAt = new Date()): string {
  const fmt = (v: ExportCell) => (v === null || v === undefined ? '' : typeof v === 'number' ? v.toLocaleString(currentLocale()) : String(v));
  const head = t.headers.map((h) => `<th>${esc(h)}</th>`).join('');
  const body = t.rows.map((r) => `<tr>${r.map((v) => `<td${typeof v === 'number' ? ' class="n"' : ''}>${esc(fmt(v))}</td>`).join('')}</tr>`).join('');
  const when = printedAt.toLocaleString(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(t.title)}</title>` +
    '<style>body{font:12px system-ui,sans-serif;margin:24px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:GrayText}' +
    'table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid;border-color:ButtonBorder;padding:4px 6px;text-align:left}' +
    'th{font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums}@page{margin:12mm}</style></head><body>' +
    `<h1>${esc(t.title)}</h1><p>${t.subtitle ? `${esc(t.subtitle)} · ` : ''}${translate('{n} satır', { n: t.rows.length })} · ${esc(when)}</p>` +
    `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
  );
}

/** Dosya adı: Türkçe harfler korunur, dosya sisteminde sorunlu karakterler atılır. */
export function fileNameOf(title: string, ext: string, day = new Date()): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'liste';
  return `${base} ${day.toISOString().slice(0, 10)}.${ext}`;
}
