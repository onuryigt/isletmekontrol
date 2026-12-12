import type { BillingPeriod } from '../api/types';

/**
 * Fiyat sayfasında seçilen şube sayısı ve ödeme dönemi. Kayıtta saklanır,
 * abonelik ekranı ilk açılışta bu seçimle gelir. Para çekmez, yalnızca
 * önerilen başlangıç değeridir.
 */
export interface PlanIntent {
  branches: number;
  period: BillingPeriod;
}

const KEY = 'ik.planIntent';

/** Adres satırındaki `?sube=3&donem=yillik` değerlerini okur; geçersizse null. */
export function planIntentFromSearch(search: string, maxBranches = 500): PlanIntent | null {
  const q = new URLSearchParams(search);
  const raw = q.get('sube');
  if (raw === null) return null;
  const branches = Number(raw);
  if (!Number.isInteger(branches) || branches < 1 || branches > maxBranches) return null;
  const period: BillingPeriod = (q.get('donem') ?? '').toLocaleLowerCase('tr') === 'yillik' ? 'YEARLY' : 'MONTHLY';
  return { branches, period };
}

export function planIntentSearch(p: PlanIntent): string {
  return `?sube=${p.branches}&donem=${p.period === 'YEARLY' ? 'yillik' : 'aylik'}`;
}

export function savePlanIntent(p: PlanIntent | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {
    // Depolama kapalıysa seçim yalnızca hatırlanmaz.
  }
}

export function readPlanIntent(): PlanIntent | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PlanIntent>;
    if (!Number.isInteger(v.branches) || (v.branches as number) < 1) return null;
    if (v.period !== 'MONTHLY' && v.period !== 'YEARLY') return null;
    return { branches: v.branches as number, period: v.period };
  } catch {
    return null;
  }
}
