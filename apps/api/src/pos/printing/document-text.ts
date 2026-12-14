/**
 * POS-6: yapılandırılmış fiş belgesinin (PrintDocument) düz metin çıktısı.
 * Kuyrukta `content` olarak saklanır: panelde ön izleme, sahte sürücü çıktısı
 * ve köprü ESC/POS üretemezse düz metin basımı bundan yapılır.
 *
 * Kurallar: satır genişliği `columns`; hizalama boşlukla; büyük yazı (size 2/3)
 * metinde yer kaplamaz, yalnız hizalama genişliği bölünür; ayraç satırı tam
 * genişlik; qr/barkod/görsel köşeli parantezle yer tutucu; uzun metin sözcükten
 * kırılır.
 */
import type { PrintDocument, PrintLine } from './print-types';

const ALLOWED_COLUMNS = [32, 42, 48];

export function clampColumns(n: unknown): number {
  const c = Number(n);
  return ALLOWED_COLUMNS.includes(c) ? c : 48;
}

/** Metni genişliğe göre sözcükten kırar; tek sözcük genişlikten uzunsa böler. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (let w of words) {
      while (w.length > width) {
        if (line) (out.push(line), (line = ''));
        out.push(w.slice(0, width));
        w = w.slice(width);
      }
      if (!w) continue;
      if (!line) line = w;
      else if (line.length + 1 + w.length <= width) line += ` ${w}`;
      else (out.push(line), (line = w));
    }
    if (line) out.push(line);
  }
  return out;
}

function align(text: string, width: number, how: PrintLine['align']): string {
  if (text.length >= width || how === 'left' || !how) return text;
  const pad = width - text.length;
  if (how === 'right') return ' '.repeat(pad) + text;
  return ' '.repeat(Math.floor(pad / 2)) + text;
}

export function lineToText(l: PrintLine, columns: number): string[] {
  const kind = l.kind ?? 'text';
  switch (kind) {
    case 'divider':
      return [(l.char || '-').slice(0, 1).repeat(columns)];
    case 'feed':
      return [''];
    case 'cut':
      return ['- - - - (kes) - - - -'.slice(0, columns)];
    case 'qr':
      return [align(`[QR: ${l.value ?? l.text ?? ''}]`.slice(0, columns), columns, l.align ?? 'center')];
    case 'barcode':
      return [align(`[BARKOD: ${l.value ?? l.text ?? ''}]`.slice(0, columns), columns, l.align ?? 'center')];
    case 'image':
      return [align('[LOGO]', columns, l.align ?? 'center')];
    default: {
      const size = l.size && l.size > 1 ? l.size : 1;
      const width = Math.max(8, Math.floor(columns / size));
      let text = l.text ?? '';
      if (l.bold || size > 1 || l.invert) text = text.toLocaleUpperCase('tr-TR');
      const lines = wrap(text, width).map((t) => align(t, width, l.align));
      return l.invert ? lines.map((t) => `█ ${t.trim()} █`.slice(0, columns)) : lines;
    }
  }
}

/** Belgenin metin çıktısı (satır sonu `\n`, sonda satır sonu yok). */
export function documentToText(doc: PrintDocument): string {
  const columns = clampColumns(doc.columns);
  const out: string[] = [];
  for (const l of doc.lines ?? []) out.push(...lineToText(l, columns));
  if (doc.cut) out.push(...lineToText({ kind: 'cut' }, columns));
  return out.map((s) => s.replace(/\s+$/, '')).join('\n');
}

/** İki sütunlu satır: sol metin + sağa yaslı değer (ör. "Çay x2 ........ 40,00"). */
export function twoColumns(left: string, right: string, columns: number): string {
  const space = columns - left.length - right.length;
  if (space >= 1) return left + ' '.repeat(space) + right;
  return `${left.slice(0, Math.max(0, columns - right.length - 1))} ${right}`;
}
