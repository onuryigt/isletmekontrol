/** Personelin açık vardiya ekranı: özet satırı ve kartta süre / ne zaman. */
import type { StaffOpenShift } from '../../api/types';
import { hoursText, shiftMinutes, untilText } from './myShiftInsights';
import { t } from '../../i18n';

export interface OpenShiftSummary {
  /** Şu an başvurabileceği. */
  applicable: number;
  /** Başvurduğu ve sonucu bekleyen. */
  waiting: number;
  /** Sonuçlanan başvurularından kaçı kendisine verildi. */
  won: number;
  decided: number;
}

export function openShiftSummary(list: StaffOpenShift[]): OpenShiftSummary {
  const live = list.filter((o) => o.state === 'OPEN');
  const decided = list.filter((o) => o.state !== 'OPEN' && (o.myApplication || o.filledByMe));
  return {
    applicable: live.filter((o) => o.canApply && o.myApplication?.status !== 'APPLIED').length,
    waiting: live.filter((o) => o.myApplication?.status === 'APPLIED').length,
    won: decided.filter((o) => o.filledByMe || o.myApplication?.status === 'SELECTED').length,
    decided: decided.length,
  };
}

/** "2 vardiyaya başvurabilirsiniz · 1 başvurunuz sonuç bekliyor · son 30 günde 3 başvurunuzun 1'i size verildi". */
export function summaryText(s: OpenShiftSummary): string | null {
  const parts: string[] = [];
  if (s.applicable) parts.push(t('{applicable} vardiyaya başvurabilirsiniz', { applicable: s.applicable }));
  if (s.waiting) parts.push(t('{waiting} başvurunuz sonuç bekliyor', { waiting: s.waiting }));
  if (s.decided) parts.push(s.won ? t('son 30 günde {decided} başvurunuzun {won} tanesi size verildi', { decided: s.decided, won: s.won }) : t('son 30 günde {decided} başvurunuz sonuçlandı', { decided: s.decided }));
  return parts.length ? parts.join(' · ') : null;
}

/** Kartta: "5 sa · 3 gün sonra". Geçmiş vardiyada yalnız süre. */
export function whenText(o: Pick<StaffOpenShift, 'startsAt' | 'endsAt'>, now = new Date()): string {
  const length = hoursText(shiftMinutes(o));
  const until = Math.round((new Date(o.startsAt).getTime() - now.getTime()) / 60_000);
  return until > 0 ? `${length} · ${t('{sure} sonra', { sure: untilText(until) })}` : length;
}
