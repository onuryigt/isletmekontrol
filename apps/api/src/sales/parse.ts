/**
 * Kasa dosyalarındaki tutar, tarih ve saatleri okuma (saf mantık).
 *
 * Hücre değeri metin ya da sayı olabilir: web arayüzü Excel dosyasındaki
 * sayı hücrelerini sayı olarak gönderir (ondalık ayırıcı sorunu olmasın
 * diye), CSV'deki her şey metindir.
 */
import { tzOffsetMinutes } from '../reports/period';

export type Cell = string | number | null | undefined;
export type DecimalSeparator = ',' | '.';
export type DateOrder = 'DMY' | 'MDY' | 'YMD';

const MAX_KURUS = 2_000_000_000;

/** Boş hücre mi? */
export function isBlank(v: Cell): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

export function cellText(v: Cell): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v) : v.trim();
}

/**
 * Tutarı kuruşa çevirir. "1.234,50", "1234.5", "₺ 45,00", "-12,5 TL", "(12,50)".
 * Okunamazsa null.
 */
export function parseAmount(v: Cell, sep: DecimalSeparator): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) * 100 <= MAX_KURUS ? Math.round(v * 100) : null;
  if (isBlank(v)) return null;
  let s = String(v).trim().replace(/[₺\s ]/g, '').replace(/(TL|TRY)$/i, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (s.startsWith('+')) s = s.slice(1);
  const thousands = sep === ',' ? '.' : ',';
  // Binlik ayırıcı yalnızca üçlü gruplar arasında kabul edilir.
  const groups = new RegExp(`^\\d{1,3}(\\${thousands}\\d{3})+(\\${sep}\\d+)?$`);
  if (groups.test(s)) s = s.split(thousands).join('');
  if (!new RegExp(`^\\d+(\\${sep}\\d+)?$`).test(s)) return null;
  const n = Number(s.replace(sep, '.'));
  if (!Number.isFinite(n) || n * 100 > MAX_KURUS) return null;
  const kurus = Math.round(n * 100);
  return negative ? -kurus : kurus;
}

/** Miktar: "2", "1,5", "0.250". Okunamazsa null. */
export function parseQuantity(v: Cell, sep: DecimalSeparator): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
  if (isBlank(v)) return null;
  const s = String(v).trim().replace(/\s/g, '');
  if (!new RegExp(`^-?\\d+(\\${sep}\\d+)?$`).test(s)) return null;
  const n = Number(s.replace(sep, '.'));
  if (!Number.isFinite(n) || Math.abs(n) >= 1_000_000_000) return null;
  return Math.round(n * 1000) / 1000;
}

export interface WallClock {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
}

function validWall(w: WallClock): boolean {
  if (w.y < 2000 || w.y > 2100 || w.m < 1 || w.m > 12 || w.d < 1 || w.hh > 23 || w.mm > 59 || w.ss > 59) return false;
  const probe = new Date(Date.UTC(w.y, w.m - 1, w.d));
  return probe.getUTCMonth() === w.m - 1 && probe.getUTCDate() === w.d;
}

/** Excel seri günü (1899-12-30'dan beri gün, kesir = saat) → duvar saati. */
export function excelSerialToWall(serial: number): WallClock | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 80_000) return null;
  const ms = Math.round((serial - 25_569) * 86_400_000 / 1000) * 1000;
  const t = new Date(ms);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes(), ss: t.getUTCSeconds() };
}

/** Saat hücresi: "13:45", "13:45:10", "9.05", Excel kesri (0,5 = 12:00). */
export function parseTime(v: Cell): { hh: number; mm: number; ss: number } | null {
  if (typeof v === 'number') {
    if (!(v >= 0 && v < 1)) return null;
    const total = Math.round(v * 86_400);
    return { hh: Math.floor(total / 3600) % 24, mm: Math.floor(total / 60) % 60, ss: total % 60 };
  }
  if (isBlank(v)) return null;
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/.exec(String(v).trim());
  if (!m) return null;
  const t = { hh: Number(m[1]), mm: Number(m[2]), ss: Number(m[3] ?? 0) };
  return t.hh <= 23 && t.mm <= 59 && t.ss <= 59 ? t : null;
}

export type ParsedDateTime = { kind: 'instant'; at: Date } | { kind: 'wall'; wall: WallClock; hasTime: boolean };

/**
 * Tarih (ve varsa saat) hücresi. Saat dilimi yazılmış ISO değerler kesin bir
 * an verir; diğerleri şubenin yerel saatidir.
 */
export function parseDateTime(v: Cell, order: DateOrder): ParsedDateTime | null {
  if (typeof v === 'number') {
    const wall = excelSerialToWall(v);
    return wall && validWall(wall) ? { kind: 'wall', wall, hasTime: v % 1 !== 0 } : null;
  }
  if (isBlank(v)) return null;
  const s = String(v).trim();
  // ISO, saat dilimiyle: kesin an.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const at = new Date(s);
    return Number.isNaN(at.getTime()) ? null : { kind: 'instant', at };
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(s);
  const local = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})(?:[ T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?$/.exec(s);
  let wall: WallClock | null = null;
  let hasTime = false;
  if (iso) {
    wall = { y: +iso[1], m: +iso[2], d: +iso[3], hh: +(iso[4] ?? 0), mm: +(iso[5] ?? 0), ss: +(iso[6] ?? 0) };
    hasTime = iso[4] !== undefined;
  } else if (local) {
    const [a, b, c] = [local[1], local[2], local[3]];
    let y: number, m: number, d: number;
    if (a.length === 4) [y, m, d] = [+a, +b, +c];
    else if (order === 'MDY') [m, d, y] = [+a, +b, +c];
    else [d, m, y] = [+a, +b, +c];
    if (y < 100) y += 2000;
    wall = { y, m, d, hh: +(local[4] ?? 0), mm: +(local[5] ?? 0), ss: +(local[6] ?? 0) };
    hasTime = local[4] !== undefined;
  }
  if (!wall || !validWall(wall)) return null;
  return { kind: 'wall', wall, hasTime };
}

/** Bir saat dilimindeki duvar saatinin UTC anı (yaz saati geçişleri dahil). */
export function wallToUtc(w: WallClock, timeZone: string): Date {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, w.ss);
  let t = guess - tzOffsetMinutes(new Date(guess), timeZone) * 60_000;
  t = guess - tzOffsetMinutes(new Date(t), timeZone) * 60_000;
  return new Date(t);
}

/** Türkçe büyük/küçük harf ve boşluk farkını yok sayan karşılaştırma anahtarı. */
export function normKey(s: string): string {
  return s.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
}
