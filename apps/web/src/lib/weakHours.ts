/** Masrafını çıkarmayan saatler: `GET /reports/labor-cost/weak-hours` (docs/sozlesme/masrafini-cikarmayan-saatler.md). */
import { useAccountQuery } from './queries';

export interface WeakHour {
  kind: 'START' | 'MIDDLE' | 'END' | 'ALL';
  /** 1 Pazartesi ... 7 Pazar. */
  weekdays: number[];
  startMinute: number;
  endMinute: number;
  sales: number;
  kept: number;
  cost: number;
  weeklyGap: number;
  people: number;
  affordable: number;
  lostDays: number;
  days: number;
}

export interface WeakHoursReport {
  branchId: string;
  weeks: number;
  from: string;
  to: string;
  currency: string;
  status: 'OK' | 'NO_SALES_ACCESS' | 'NO_SALES' | 'NO_STAFF' | 'NO_RATES' | 'FEW_DAYS';
  materialPct: number | null;
  days: number;
  plannedDays: number;
  missingRates: number;
  monthlyPct: number;
  weeklyGap: number;
  items: WeakHour[];
}

export const useWeakHours = (branchId: string) =>
  useAccountQuery<WeakHoursReport>('labor-cost', `/reports/labor-cost/weak-hours?branchId=${branchId}`, !!branchId, ['weak-hours', branchId]);
