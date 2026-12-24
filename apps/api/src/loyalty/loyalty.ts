/**
 * Sadakat (55. aşama): saf hesaplar.
 *
 * Program türleri:
 *  - STAMP    : her uygun alışveriş 1 damga; eşik dolunca 1 ödül (damga düşer).
 *  - POINTS   : harcamanın yüzdesi kadar para puan (1 puan = 1 kuruş);
 *               kullanımda puan düşer, indirim olarak verilir.
 *  - DISCOUNT : üye her alışverişte yüzde indirim alır (en çok tutar ve
 *               kullanım sıklığı sınırıyla); bakiye tutulmaz.
 */
import { randomInt } from 'node:crypto';

import { dayIn } from '../workforce/dates';

export type ProgramType = 'STAMP' | 'POINTS' | 'DISCOUNT';
export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'UNLIMITED';
export const FREQUENCIES: Frequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'UNLIMITED'];
export const PROGRAM_TYPES: ProgramType[] = ['STAMP', 'POINTS', 'DISCOUNT'];

/** İşlem kaydında eski ve yeni değeriyle yazılan program kuralları. */
export const AUDITED_RULES = ['name', 'type', 'active', 'stampThreshold', 'stampReward', 'earnRateBp', 'minSpend', 'discountRateBp', 'discountCap', 'discountFrequency', 'expiryDays'] as const;

export const PROGRAM_TYPE_LABEL: Record<ProgramType, string> = {
  STAMP: 'Damga kartı',
  POINTS: 'Para puan',
  DISCOUNT: 'Yüzde indirim',
};
export const FREQUENCY_LABEL: Record<Frequency, string> = {
  DAILY: 'Günde bir',
  WEEKLY: 'Haftada bir',
  MONTHLY: 'Ayda bir',
  UNLIMITED: 'Sınırsız',
};

export interface ProgramRules {
  type: ProgramType;
  stampThreshold: number;
  earnRateBp: number;
  minSpend: number;
  discountRateBp: number;
  discountCap: number | null;
  discountFrequency: string;
  /** Kademenin tavanı: bir alışverişte en çok bu kadar puan. */
  earnCap?: number | null;
}

/** Bir alışverişte kazanılan damga ya da puan. En az harcamanın altında 0. */
export function earnFor(p: ProgramRules, amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0 || amount < p.minSpend) return 0;
  if (p.type === 'STAMP') return 1;
  if (p.type === 'POINTS') return Math.min(Math.floor((amount * p.earnRateBp) / 10_000), p.earnCap ?? Infinity);
  return 0;
}

/** Alışveriş programa uygun mu (en az harcama)? İndirim programında ziyaret sayılır. */
export const qualifies = (p: ProgramRules, amount: number) => Number.isFinite(amount) && amount > 0 && amount >= p.minSpend;

/** Kullanılabilir ödül sayısı (damga) ya da puan (para puan). */
export function available(p: ProgramRules, balance: number): number {
  if (p.type === 'STAMP') return p.stampThreshold > 0 ? Math.max(0, Math.floor(balance / p.stampThreshold)) : 0;
  if (p.type === 'POINTS') return Math.max(0, balance);
  return 0;
}

/** Yüzde indirim programında bu harcamaya düşen indirim (kuruş). */
export function discountFor(p: ProgramRules, amount: number): number {
  if (!qualifies(p, amount)) return 0;
  const d = Math.floor((amount * p.discountRateBp) / 10_000);
  return p.discountCap !== null && p.discountCap !== undefined ? Math.min(d, p.discountCap) : d;
}

/** İki an, sıklık penceresinde aynı döneme mi düşüyor (şubenin saat diliminde)? */
export function sameWindow(freq: string, a: Date, b: Date, tz: string): boolean {
  if (freq === 'UNLIMITED') return false;
  const da = dayIn(a, tz);
  const db = dayIn(b, tz);
  if (freq === 'DAILY') return da === db;
  if (freq === 'MONTHLY') return da.slice(0, 7) === db.slice(0, 7);
  // Hafta pazartesi başlar.
  const monday = (day: string) => {
    const d = new Date(`${day}T00:00:00.000Z`);
    const dow = (d.getUTCDay() + 6) % 7;
    return new Date(d.getTime() - dow * 86_400_000).toISOString().slice(0, 10);
  };
  return monday(da) === monday(db);
}

/** 8 haneli üye kart kodu (0 ile başlamaz). */
export function newMemberCode(): string {
  return String(randomInt(10_000_000, 100_000_000));
}

/** Puanın ya da damganın düştüğü an: son hareketten `expiryDays` gün sonra. */
export function expiresAt(lastActivityAt: Date | null, expiryDays: number | null): Date | null {
  if (!expiryDays || !lastActivityAt) return null;
  return new Date(lastActivityAt.getTime() + expiryDays * 86_400_000);
}

/** Telefon numarasını gösterirken ortasını gizler: 0532 *** ** 67. */
export function maskMobile(normalized: string | null): string | null {
  if (!normalized) return null;
  const local = normalized.startsWith('90') ? `0${normalized.slice(2)}` : normalized;
  return local.length >= 11 ? `${local.slice(0, 4)} *** ** ${local.slice(-2)}` : '***';
}

/** Telefonu okunur biçimde yazar: 0532 123 45 67. */
export function formatMobile(normalized: string | null): string | null {
  if (!normalized) return null;
  const local = normalized.startsWith('90') ? `0${normalized.slice(2)}` : normalized;
  return local.length === 11 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7, 9)} ${local.slice(9)}` : local;
}
