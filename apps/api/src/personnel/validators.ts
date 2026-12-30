/**
 * Özlük alanlarının doğrulanması ve türetilen değerler (saf mantık).
 */
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';

/** T.C. kimlik numarası: 11 hane, ilk hane 0 olamaz, son iki hane denetim hanesi. */
export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const d = value.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  if (tenth !== d[9]) return false;
  const eleventh = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return eleventh === d[10];
}

/** Boşluksuz ve büyük harfli IBAN. */
export function normalizeIban(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}

/** IBAN: ülke kodu + 2 denetim hanesi + en çok 30 karakter; mod 97 denetimi. TR için 26 karakter. */
export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith('TR') && iban.length !== 26) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const n = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of n) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem === 1;
}

/**
 * Kimlik numarası: Türkiye uyruklu (ya da uyruk girilmemiş ve 11 haneli)
 * değerde T.C. kimlik denetimi; başka uyrukta 5-20 karakter harf/rakam
 * (pasaport ya da yabancı kimlik numarası).
 */
export function nationalIdError(value: string, nationality?: string | null): string | null {
  const v = value.trim();
  if (!nationality || nationality === 'TR') {
    if (/^\d{11}$/.test(v) || nationality === 'TR') return isValidTckn(v) ? null : tmsg('T.C. kimlik numarası geçersiz.');
  }
  return /^[A-Za-z0-9]{5,20}$/.test(v) ? null : tmsg('Kimlik numarası 5-20 karakter harf ve rakamdan oluşmalı.');
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

export function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = dayDate(day);
  return !Number.isNaN(d.getTime()) && isoDay(d) === day;
}

export interface Seniority {
  years: number;
  months: number;
  days: number;
  totalDays: number;
}

/** İşe girişten `until` gününe (dahil değil) kıdem: tam yıl, ay, gün. Gelecekteki giriş için `null`. */
export function seniority(hiredOn: string, until: string): Seniority | null {
  if (!isRealDay(hiredOn) || !isRealDay(until) || hiredOn > until) return null;
  const [hy, hm, hd] = hiredOn.split('-').map(Number);
  const [uy, um, ud] = until.split('-').map(Number);
  let years = uy - hy;
  let months = um - hm;
  let days = ud - hd;
  if (days < 0) {
    months -= 1;
    // Önceki ayın gün sayısı.
    days += new Date(Date.UTC(uy, um - 1, 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  const totalDays = Math.round((dayDate(until).getTime() - dayDate(hiredOn).getTime()) / 86_400_000);
  return { years, months, days, totalDays };
}

export function seniorityText(s: Seniority | null, lang: Lang = 'tr'): string | null {
  if (!s) return null;
  const parts: string[] = [];
  if (s.years) parts.push(t(lang, '{n} yıl', { n: s.years }));
  if (s.months) parts.push(t(lang, '{n} ay', { n: s.months }));
  if (!s.years && (s.days || !s.months)) parts.push(t(lang, '{n} gün', { n: s.days }));
  return parts.join(' ');
}

/** Doğum gününden bugüne tam yaş. */
export function ageOn(birthDate: string, today: string): number | null {
  const s = seniority(birthDate, today);
  return s ? s.years : null;
}

export type DocumentStatus = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_EXPIRY';

/** Belgenin durumu: bitiş yoksa süresiz; bugün dahil geçerli; uyarı günü içindeyse "yakında". */
export function documentStatus(expiresOn: string | null, warnDays: number, today: string): { status: DocumentStatus; daysLeft: number | null } {
  if (!expiresOn) return { status: 'NO_EXPIRY', daysLeft: null };
  const daysLeft = Math.round((dayDate(expiresOn).getTime() - dayDate(today).getTime()) / 86_400_000);
  if (daysLeft < 0) return { status: 'EXPIRED', daysLeft };
  if (daysLeft <= warnDays) return { status: 'EXPIRING', daysLeft };
  return { status: 'VALID', daysLeft };
}
