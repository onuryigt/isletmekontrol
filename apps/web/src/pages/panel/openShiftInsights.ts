/** Açık vardiyalar sayfası için saf hesaplar (derinlik turu). */
import type { OpenShift } from '../../api/types';
import { t } from '../../i18n';

const HOUR = 3_600_000;

/** Başlamasına bu kadar saat kala hâlâ boşsa riskli sayılır. */
export const SOON_HOURS = 48;

export const hoursToStart = (o: Pick<OpenShift, 'startsAt'>, now: Date) => (new Date(o.startsAt).getTime() - now.getTime()) / HOUR;

/** Açık ve yakında başlıyor; başvuran yoksa en riskli. */
export function startRisk(o: OpenShift, now: Date): 'none' | 'soon' | 'empty' {
  if (o.state !== 'OPEN') return 'none';
  const h = hoursToStart(o, now);
  if (h < 0 || h > SOON_HOURS) return 'none';
  return o.applicantCount > 0 ? 'soon' : 'empty';
}

/** "5 sa", "2 gün". */
export function startsInText(hours: number): string {
  if (hours < 1) return t('{n} dk', { n: Math.max(1, Math.round(hours * 60)) });
  if (hours < 48) return t('{n} sa', { n: Math.round(hours) });
  return t('{n} gün', { n: Math.round(hours / 24) });
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface OpenShiftStats {
  open: number;
  emptySoon: number;
  awaitingChoice: number;
  filled: number;
  unfilled: number;
  fillPct: number | null;
  medianFillHours: number | null;
  avgApplicants: number | null;
}

/** Açık listesi + son 30 gün sonuçlananlar (kaldırılanlar doldurma oranına girmez). */
export function openShiftStats(open: OpenShift[], done: OpenShift[], now: Date): OpenShiftStats {
  const filled = done.filter((o) => o.state === 'FILLED');
  const unfilled = done.filter((o) => o.state === 'PAST').length;
  const closed = filled.length + unfilled;
  const times = filled.filter((o) => o.filledAt).map((o) => (new Date(o.filledAt!).getTime() - new Date(o.createdAt).getTime()) / HOUR).filter((h) => h >= 0);
  const counted = [...filled, ...done.filter((o) => o.state === 'PAST')];
  return {
    open: open.length,
    emptySoon: open.filter((o) => startRisk(o, now) === 'empty').length,
    awaitingChoice: open.filter((o) => o.applications.some((a) => a.status === 'APPLIED')).length,
    filled: filled.length,
    unfilled,
    fillPct: closed ? Math.round((filled.length / closed) * 100) : null,
    medianFillHours: median(times),
    avgApplicants: counted.length ? Math.round((counted.reduce((s, o) => s + o.applicantCount, 0) / counted.length) * 10) / 10 : null,
  };
}

/** Açıklar en yakın başlayan önce; odaklanan en üstte. */
export function arrangeOpen(list: OpenShift[], focusId?: string): OpenShift[] {
  return [...list].sort((a, b) => {
    if (a.id === focusId) return -1;
    if (b.id === focusId) return 1;
    return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
  });
}

export interface TakerRow {
  id: string;
  name: string;
  applied: number;
  selected: number;
}

/** Kim açık vardiyalara başvuruyor ve kim alıyor (açık + son 30 gün). */
export function takers(open: OpenShift[], done: OpenShift[]): TakerRow[] {
  const rows = new Map<string, TakerRow>();
  for (const o of [...open, ...done]) {
    for (const a of o.applications) {
      if (a.status === 'WITHDRAWN') continue;
      const row = rows.get(a.membershipId) ?? { id: a.membershipId, name: a.fullName, applied: 0, selected: 0 };
      row.applied += 1;
      if (a.status === 'SELECTED') row.selected += 1;
      rows.set(a.membershipId, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.selected - a.selected || b.applied - a.applied || a.name.localeCompare(b.name, 'tr'));
}
