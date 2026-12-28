import { dayKey } from './format';

/** Dönem sunucuda işletmenin takvimine göre seçilir. Eski yanıtlarda cihaz gününü koru. */
export function bonusDay(today?: string): string {
  if (today && /^\d{4}-\d{2}-\d{2}$/.test(today)) {
    const time = Date.parse(today + 'T00:00:00Z');
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === today) return today;
  }
  return dayKey(new Date());
}
