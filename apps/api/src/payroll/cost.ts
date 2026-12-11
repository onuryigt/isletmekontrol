/**
 * Personel maliyeti (saf mantık, veritabanına dokunmaz).
 *
 * Maliyet giriş-çıkış kayıtlarından hesaplanır: bir zaman aralığında
 * çalışılan dakika × kişinin o gün geçerli saatlik maliyeti. Aylık ücret
 * `monthlyHours` saate bölünerek saatliğe çevrilir (Türkiye'de haftalık 45
 * saatten ayda 225 saat). Vardiya planı aynı yolla "planlanan maliyet" verir.
 *
 * Tutarlar kuruş. Ara toplamlar kesirli tutulur, sonda yuvarlanır.
 */
import { workedMinutesWithin } from '../reports/punctuality';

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
