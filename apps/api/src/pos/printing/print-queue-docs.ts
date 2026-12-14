/**
 * POS-6: şablon gerektirmeyen küçük belgeler: deneme çıktısı (TEST) ve
 * yazıcıya serbest mesaj (MESSAGE). Fiş şablonu servisine bağlı değildir;
 * şablon henüz yoksa da yazıcı denenebilir.
 */
import { clampColumns } from './document-text';
import type { PrintDocument } from './print-types';

/** Yazıcıya serbest mesajın en çok uzunluğu (Kardo `PRINTER_MESSAGE_MAX`). */
export const PRINTER_MESSAGE_MAX = 200;

const fmt = (at: Date, timezone: string) => {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: timezone,
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 16).replace('T', ' ');
  }
};

export function testDocument(p: {
  printerName: string;
  connection: string;
  columns: number;
  branchName: string;
  businessName: string;
  staffName?: string | null;
  at: Date;
  timezone: string;
}): PrintDocument {
  const columns = clampColumns(p.columns);
  return {
    columns,
    cut: true,
    beep: true,
    lines: [
      { text: 'DENEME ÇIKTISI', align: 'center', bold: true, size: 2 },
      { kind: 'divider' },
      { text: p.businessName, align: 'center' },
      { text: p.branchName, align: 'center' },
      { kind: 'feed' },
      { text: `Yazıcı: ${p.printerName}` },
      { text: `Bağlantı: ${p.connection}` },
      { text: `Satır genişliği: ${columns} karakter` },
      { text: `Zaman: ${fmt(p.at, p.timezone)}` },
      ...(p.staffName ? [{ text: `Gönderen: ${p.staffName}` }] : []),
      { kind: 'divider' },
      { text: '1234567890'.repeat(Math.ceil(columns / 10)).slice(0, columns) },
      { text: 'ÇĞİÖŞÜ çğıöşü', align: 'center' },
      { text: 'Bu satırı okuyabiliyorsanız yazıcı hazır.', align: 'center' },
    ],
  };
}

export function messageDocument(p: {
  message: string;
  printerName: string;
  columns: number;
  staffName: string;
  terminalName: string;
  tableName?: string | null;
  at: Date;
  timezone: string;
}): PrintDocument {
  return {
    columns: clampColumns(p.columns),
    cut: true,
    beep: true,
    lines: [
      { text: 'MESAJ', align: 'center', bold: true, size: 2, invert: true },
      ...(p.tableName ? [{ text: `Masa: ${p.tableName}`, bold: true, size: 2 as const }] : []),
      { text: `${p.staffName} · ${p.terminalName}` },
      { text: fmt(p.at, p.timezone) },
      { kind: 'divider' },
      { text: p.message, size: 2 },
      { kind: 'divider' },
    ],
  };
}
