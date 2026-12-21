/** Satışlar sayfasının filtreleri ve sorgu dizesi (sayfa ve sekmeler ortak kullanır). */
import { addDays, dayKey } from '../../lib/format';
import { t } from '../../i18n';

export interface SalesFilters {
  from: string;
  to: string;
  businessId: string;
  branchId: string;
  compare: '' | 'previous' | 'lastYear';
}

/** Son 30 gün, bugün dahil; önceki dönemle karşılaştırmalı. */
export function defaultSalesFilters(now = new Date()): SalesFilters {
  return { from: dayKey(addDays(now, -29)), to: dayKey(now), businessId: '', branchId: '', compare: 'previous' };
}

/** Satış raporu sorgu dizesi. Şube seçiliyse işletme gönderilmez. */
export function salesQuery(f: SalesFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  p.set('from', f.from);
  p.set('to', f.to);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

export function salesRangeError(f: Pick<SalesFilters, 'from' | 'to'>): string | null {
  if (!f.from || !f.to) return t('Başlangıç ve bitiş gününü seçin.');
  if (f.from > f.to) return t('Başlangıç günü bitişten sonra olamaz.');
  const days = (new Date(`${f.to}T00:00:00Z`).getTime() - new Date(`${f.from}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  if (days > 366) return t('Bir rapor en fazla 366 günü kapsayabilir.');
  return null;
}
