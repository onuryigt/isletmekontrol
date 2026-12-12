/**
 * Personel maliyeti (saf mantık, veritabanına dokunmaz).
 *
 * Maliyet giriş-çıkış kayıtlarından hesaplanır: bir zaman aralığında
 * çalışılan net dakika (ücretsiz molalar düşülmüş, 29. aşama) × kişinin o
 * gün geçerli saatlik maliyeti. Aylık ücret
 * `monthlyHours` saate bölünerek saatliğe çevrilir (Türkiye'de haftalık 45
 * saatten ayda 225 saat). Vardiya planı aynı yolla "planlanan maliyet" verir.
 *
 * Tutarlar kuruş. Ara toplamlar kesirli tutulur, sonda yuvarlanır.
 */
import { workedMinutesWithin } from '../reports/punctuality';
import type { BreakIn } from '../workforce/breaks';
import { countedEnd } from '../workforce/open-record';

export type PayTypeIn = 'HOURLY' | 'MONTHLY';

export interface PayRateIn {
  membershipId: string;
  payType: PayTypeIn;
  /** Kuruş: saatlikte bir saat, aylıkta bir ay. */
  amount: number;
  monthlyHours: number;
  /** Geçerlilik başlangıç günü (UTC gece yarısı). */
  effectiveFrom: Date;
}

export interface WorkRecordIn {
  membershipId: string;
  branchId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  /** Molalar (29. aşama): ücretsiz olanlar çalışılan süreden ve maliyetten düşülür. */
  breaks?: readonly BreakIn[];
}

export interface PlannedShiftIn {
  membershipId: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface LaborWindow {
  start: Date;
  end: Date;
  /** Ücretin hangi güne göre seçileceği (UTC gece yarısı). */
  day: Date;
}

export interface LaborFigures {
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
  /** Henüz çıkış yapılmamış kayıt (maliyet şu ana kadar sayılır). */
  openRecords: number;
  /** Çalışıp o gün geçerli ücreti olmayan kişiler (maliyete katılmadı). */
  missingRate: string[];
}

/** Ücretin saatlik karşılığı (kuruş, kesirli). */
export function hourlyCost(rate: Pick<PayRateIn, 'payType' | 'amount' | 'monthlyHours'>): number {
  if (rate.payType === 'HOURLY') return rate.amount;
  return rate.amount / Math.max(1, rate.monthlyHours);
}

/** Kişiye göre gruplanmış ücretlerden, verilen günde geçerli olanı. */
export class RateBook {
  private readonly byMember = new Map<string, PayRateIn[]>();

  constructor(rates: PayRateIn[]) {
    for (const r of rates) {
      const list = this.byMember.get(r.membershipId) ?? [];
      list.push(r);
      this.byMember.set(r.membershipId, list);
    }
    // En yeni önce.
    for (const list of this.byMember.values()) list.sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  }

  on(membershipId: string, day: Date): PayRateIn | null {
    const list = this.byMember.get(membershipId);
    return list?.find((r) => r.effectiveFrom.getTime() <= day.getTime()) ?? null;
  }
}

/** Bir şube kümesi ve bir zaman aralığı için personel maliyeti. */
export function laborFor(
  window: LaborWindow,
  records: WorkRecordIn[],
  shifts: PlannedShiftIn[],
  rates: RateBook,
  now: Date,
): LaborFigures {
  let cost = 0;
  let minutes = 0;
  let plannedCost = 0;
  let plannedMinutes = 0;
  let openRecords = 0;
  const missing = new Set<string>();
  for (const r of records) {
    const m = workedMinutesWithin(r, window.start, window.end, now);
    if (m <= 0) continue;
    minutes += m;
    if (!r.clockOutAt) openRecords += 1;
    const rate = rates.on(r.membershipId, window.day);
    if (rate) cost += (m / 60) * hourlyCost(rate);
    else missing.add(r.membershipId);
  }
  for (const s of shifts) {
    const from = Math.max(s.startsAt.getTime(), window.start.getTime());
    const to = Math.min(s.endsAt.getTime(), window.end.getTime());
    if (to <= from) continue;
    const m = Math.round((to - from) / 60_000);
    plannedMinutes += m;
    const rate = rates.on(s.membershipId, window.day);
    if (rate) plannedCost += (m / 60) * hourlyCost(rate);
  }
  return {
    cost: Math.round(cost),
    minutes,
    plannedCost: Math.round(plannedCost),
    plannedMinutes,
    openRecords,
    missingRate: [...missing],
  };
}

/** Maliyetin net ciroya oranı (yüzde, bir ondalık). Ciro yoksa null. */
export function costRatio(cost: number, net: number): number | null {
  if (net <= 0) return null;
  return Math.round((cost / net) * 1000) / 10;
}

/** Bir şubenin bir günü (şubenin saat diliminde). */
export interface BranchDayWindow extends LaborWindow {
  branchId: string;
  /** "YYYY-MM-DD" */
  key: string;
}

/** Bir kişinin bir şubede bir gündeki maliyeti (kuruş, kesirli: toplarken yuvarlanır). */
export interface PersonDayLabor {
  branchId: string;
  day: string;
  membershipId: string;
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
}

/**
 * Raporlar için: maliyeti şube, gün ve kişi kırılımında verir. Her kayıt ve
 * vardiya yalnızca kendi şubesinin, kesiştiği günlerine bölünür (gece
 * yarısını geçen mesai iki güne ayrılır). Ücret her gün o gün geçerli
 * olanla hesaplanır. Sonuç kesirli kuruştur; toplamlar sonda yuvarlanır.
 */
export function laborByPersonDay(
  windows: BranchDayWindow[],
  records: WorkRecordIn[],
  shifts: PlannedShiftIn[],
  rates: RateBook,
  now: Date,
): { rows: PersonDayLabor[]; missingRate: string[] } {
  const byBranch = new Map<string, BranchDayWindow[]>();
  for (const w of windows) {
    const list = byBranch.get(w.branchId) ?? [];
    list.push(w);
    byBranch.set(w.branchId, list);
  }
  for (const list of byBranch.values()) list.sort((a, b) => a.start.getTime() - b.start.getTime());

  const acc = new Map<string, PersonDayLabor>();
  const missing = new Set<string>();
  const cell = (w: BranchDayWindow, membershipId: string) => {
    const k = `${w.branchId}|${w.key}|${membershipId}`;
    let c = acc.get(k);
    if (!c) {
      c = { branchId: w.branchId, day: w.key, membershipId, cost: 0, minutes: 0, plannedCost: 0, plannedMinutes: 0 };
      acc.set(k, c);
    }
    return c;
  };
  /** Aralıkla kesişen günler (sıralı listede ikili arama). */
  const overlapping = (list: BranchDayWindow[], from: number, to: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].end.getTime() <= from) lo = mid + 1;
      else hi = mid;
    }
    const out: BranchDayWindow[] = [];
    for (let i = lo; i < list.length && list[i].start.getTime() < to; i++) out.push(list[i]);
    return out;
  };

  for (const r of records) {
    const list = byBranch.get(r.branchId);
    if (!list) continue;
    const end = countedEnd(r, now).getTime();
    for (const w of overlapping(list, r.clockInAt.getTime(), end)) {
      const m = workedMinutesWithin(r, w.start, w.end, now);
      if (m <= 0) continue;
      const c = cell(w, r.membershipId);
      c.minutes += m;
      const rate = rates.on(r.membershipId, w.day);
      if (rate) c.cost += (m / 60) * hourlyCost(rate);
      else missing.add(r.membershipId);
    }
  }
  for (const s of shifts) {
    const list = byBranch.get(s.branchId);
    if (!list) continue;
    for (const w of overlapping(list, s.startsAt.getTime(), s.endsAt.getTime())) {
      const from = Math.max(s.startsAt.getTime(), w.start.getTime());
      const to = Math.min(s.endsAt.getTime(), w.end.getTime());
      if (to <= from) continue;
      const m = Math.round((to - from) / 60_000);
      const c = cell(w, s.membershipId);
      c.plannedMinutes += m;
      const rate = rates.on(s.membershipId, w.day);
      if (rate) c.plannedCost += (m / 60) * hourlyCost(rate);
    }
  }
  return { rows: [...acc.values()], missingRate: [...missing] };
}
