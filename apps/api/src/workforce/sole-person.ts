/**
 * Yedeği olmayan işler (docs/sozlesme/yedegi-olmayan-isler.md), saf hesap:
 * bir işi günlerin neredeyse hepsinde aynı kişi yapıyor ve başka kimse
 * yapmıyorsa o iş o kişiye bağlıdır.
 */

/** Bundan az günde yapılan iş için söz söylenmez. */
export const MIN_DAYS = 12;
/** Günlerin en az bu kadarında o kişi olmalı; başkaları en çok kalanında bulunmuş olabilir. */
const SHARE = 0.9;

/** Gün → o gün işi yapanlar. */
export type JobDays = Map<string, Set<string>>;

export interface SolePerson {
  membershipId: string;
  days: number;
  /** Kişinin bulunduğu gün. */
  own: number;
  /** İşi bu aralıkta en çok yapan başka kişi. */
  backup: { membershipId: string; days: number } | null;
}

export function solePerson(job: JobDays): SolePerson | null {
  const days = job.size;
  if (days < MIN_DAYS) return null;
  const count = new Map<string, number>();
  for (const people of job.values()) for (const p of people) count.set(p, (count.get(p) ?? 0) + 1);
  const [main, second] = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  // Yanında çalışan da işi öğreniyordur: birlikte oldukları gün de başkasının günüdür.
  const others = [...job.values()].filter((people) => [...people].some((p) => p !== main[0])).length;
  if (main[1] < days * SHARE || others > days * (1 - SHARE) + 1e-9) return null;
  return { membershipId: main[0], days, own: main[1], backup: second ? { membershipId: second[0], days: second[1] } : null };
}

/** İlk gelenle ya da son çıkanla arada bu kadar dakika varsa iş birlikte yapılmıştır. */
const TOGETHER = 15 * 60_000;

/** Günün açanları ya da kapatanları. */
export function edgePeople(marks: { membershipId: string; at: number }[], edge: 'first' | 'last'): Set<string> {
  const at = edge === 'first' ? Math.min(...marks.map((m) => m.at)) : Math.max(...marks.map((m) => m.at));
  return new Set(marks.filter((m) => Math.abs(m.at - at) <= TOGETHER).map((m) => m.membershipId));
}
