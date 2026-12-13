/**
 * Raporlar ekranının hesapları: hazır tarih aralıkları, önceki dönem,
 * özet kartları ve öne çıkanlar. Hepsi saf işlev; ekran yalnızca çizer.
 */
import type { AttendanceReport, LeaveReport, PunctualityReport, TaskReport, TaskReportRow } from '../../api/types';
import { addDays, dayKey, fmtDuration, fmtPct, fmtSignedPct, LEAVE_TYPE_LABEL, startOfWeek } from '../../lib/format';
import type { Trend } from '../../components/ui';
import { hoursText } from './personShared';

export type RangePreset = 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'last-30' | 'this-year';

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: 'this-week', label: 'Bu hafta' },
  { value: 'last-week', label: 'Geçen hafta' },
  { value: 'this-month', label: 'Bu ay' },
  { value: 'last-month', label: 'Geçen ay' },
  { value: 'last-30', label: 'Son 30 gün' },
  { value: 'this-year', label: 'Bu yıl' },
];

/** Hazır aralığın ilk ve son günü (yerel, bugün dahil). */
export function presetRange(p: RangePreset, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (p) {
    case 'this-week':
      return { from: dayKey(startOfWeek(today)), to: dayKey(today) };
    case 'last-week': {
      const mon = addDays(startOfWeek(today), -7);
      return { from: dayKey(mon), to: dayKey(addDays(mon, 6)) };
    }
    case 'this-month':
      return { from: dayKey(new Date(today.getFullYear(), today.getMonth(), 1)), to: dayKey(today) };
    case 'last-month':
      return { from: dayKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: dayKey(new Date(today.getFullYear(), today.getMonth(), 0)) };
    case 'last-30':
      return { from: dayKey(addDays(today, -29)), to: dayKey(today) };
    case 'this-year':
      return { from: dayKey(new Date(today.getFullYear(), 0, 1)), to: dayKey(today) };
  }
}

/** Seçili aralık hazır aralıklardan birine denk geliyorsa onu döner. */
export function activePreset(range: { from: string; to: string }, now = new Date()): RangePreset | null {
  for (const p of RANGE_PRESETS) {
    const r = presetRange(p.value, now);
    if (r.from === range.from && r.to === range.to) return p.value;
  }
  return null;
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const utcKey = (d: Date) => d.toISOString().slice(0, 10);

/** Aralığın gün sayısı (iki uç dahil). */
export function rangeDays(range: { from: string; to: string }): number {
  return Math.round((utc(range.to).getTime() - utc(range.from).getTime()) / 86_400_000) + 1;
}

/** Hemen önceki, aynı uzunluktaki aralık. */
export function previousRange(range: { from: string; to: string }): { from: string; to: string } {
  const n = rangeDays(range);
  const to = new Date(utc(range.from).getTime() - 86_400_000);
  const from = new Date(to.getTime() - (n - 1) * 86_400_000);
  return { from: utcKey(from), to: utcKey(to) };
}

/** Yüzde değişim; önceki sıfırsa karşılaştırma yok. */
export function pctChange(cur: number, prev: number | null | undefined): number | null {
  if (prev === null || prev === undefined || prev === 0) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

/** Yüzde puan farkı: "+3,2 puan". */
export function pointChange(cur: number | null, prev: number | null | undefined): string | undefined {
  if (cur === null || prev === null || prev === undefined) return undefined;
  const d = Math.round((cur - prev) * 10) / 10;
  if (d === 0) return '±0 puan';
  return `${d > 0 ? '+' : '-'}${Math.abs(d).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} puan`;
}

/** Zamanında ÷ (zamanında + geç + gelmedi), bir ondalık. */
export function punctuality(r: { onTime: number; late: number; absent: number }): number | null {
  const n = r.onTime + r.late + r.absent;
  return n === 0 ? null : Math.round((r.onTime / n) * 1000) / 10;
}

/** Yapılan ÷ planlanan, yüzde; plan yoksa boş. */
export function fulfilment(worked: number, planned: number): number | null {
  return planned > 0 ? Math.round((worked / planned) * 1000) / 10 : null;
}

export interface TileSpec {
  label: string;
  value: string;
  change?: string;
  trend?: Trend;
  note?: string;
}

/** Artış iyi mi kötü mü: kart rengini belirler. */
function trendOf(change: number | null, higherIsBetter: boolean | null): Trend {
  if (change === null || change === 0 || higherIsBetter === null) return 'neutral';
  return change > 0 === higherIsBetter ? 'good' : 'bad';
}

function changeTile(label: string, value: string, cur: number, prev: number | null | undefined, higherIsBetter: boolean | null, note?: string): TileSpec {
  const c = pctChange(cur, prev);
  return { label, value, note, ...(c === null ? {} : { change: fmtSignedPct(c), trend: trendOf(c, higherIsBetter) }) };
}

const PREV_NOTE = 'önceki döneme göre';

export function attendanceTiles(d: AttendanceReport, prev?: AttendanceReport): TileSpec[] {
  const diff = d.totals.workedMinutes - d.totals.plannedMinutes;
  const people = d.rows.filter((r) => r.workedMinutes > 0).length;
  const open = d.rows.reduce((s, r) => s + r.openRecords, 0);
  const edited = d.rows.reduce((s, r) => s + r.editedRecords, 0);
  const ful = fulfilment(d.totals.workedMinutes, d.totals.plannedMinutes);
  return [
    changeTile('Net çalışılan', hoursText(d.totals.workedMinutes), d.totals.workedMinutes, prev?.totals.workedMinutes, null, prev ? PREV_NOTE : undefined),
    {
      label: 'Planlanan',
      value: hoursText(d.totals.plannedMinutes),
      note: ful === null ? 'vardiya planı yok' : `${fmtPct(ful)} gerçekleşti`,
    },
    {
      label: 'Fark',
      value: diff === 0 ? '0 sa' : `${diff > 0 ? '+' : '-'}${hoursText(Math.abs(diff))}`,
      trend: diff < 0 ? 'bad' : 'neutral',
      note: diff > 0 ? 'planın üstünde' : diff < 0 ? 'planın altında' : undefined,
    },
    { label: 'Çalışan kişi', value: String(people), note: `${d.totals.records} giriş-çıkış kaydı` },
    {
      label: 'Kontrol edilecek',
      value: String(open + edited),
      trend: open > 0 ? 'bad' : 'neutral',
      note: `${open} açık kayıt · ${edited} düzeltilen`,
    },
  ];
}

function punctualityTotals(d: PunctualityReport) {
  const t = { shifts: 0, onTime: 0, late: 0, lateMinutes: 0, absent: 0, onLeave: 0, earlyLeave: 0 };
  for (const r of d.rows) {
    t.shifts += r.shifts;
    t.onTime += r.onTime;
    t.late += r.late;
    t.lateMinutes += r.lateMinutes;
    t.absent += r.absent;
    t.onLeave += r.onLeave;
    t.earlyLeave += r.earlyLeave;
  }
  return t;
}

export function punctualityTiles(d: PunctualityReport, prev?: PunctualityReport): TileSpec[] {
  const t = punctualityTotals(d);
  const p = prev ? punctualityTotals(prev) : undefined;
  const pct = punctuality(t);
  const prevPct = p ? punctuality(p) : null;
  const pts = pointChange(pct, prevPct);
  const ptsNum = pct !== null && prevPct !== null ? pct - prevPct : null;
  return [
    {
      label: 'Dakiklik',
      value: pct === null ? '–' : fmtPct(pct),
      ...(pts ? { change: pts, trend: trendOf(ptsNum, true) } : {}),
      note: pts ? PREV_NOTE : `${t.shifts} vardiya`,
    },
    changeTile('Geç kalma', String(t.late), t.late, p?.late, false, t.late ? `toplam ${fmtDuration(t.lateMinutes)}` : undefined),
    changeTile('Gelmedi', String(t.absent), t.absent, p?.absent, false),
    changeTile('Erken çıkış', String(t.earlyLeave), t.earlyLeave, p?.earlyLeave, false),
    { label: 'İzinli vardiya', value: String(t.onLeave) },
  ];
}

export function leaveTiles(d: LeaveReport, prev?: LeaveReport): TileSpec[] {
  const approved = d.rows.reduce((s, r) => s + r.approvedTotal, 0);
  const pending = d.rows.reduce((s, r) => s + r.pending, 0);
  const rejected = d.rows.reduce((s, r) => s + r.rejected, 0);
  const byType = new Map<string, number>();
  for (const r of d.rows) for (const [t, n] of Object.entries(r.approvedDays)) byType.set(t, (byType.get(t) ?? 0) + n);
  const top = [...byType.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0];
  const prevApproved = prev?.rows.reduce((s, r) => s + r.approvedTotal, 0);
  return [
    changeTile('Onaylı izin', `${approved} gün`, approved, prevApproved, null, prev ? PREV_NOTE : undefined),
    { label: 'İzin kullanan', value: String(d.rows.filter((r) => r.approvedTotal > 0).length) },
    { label: 'Bekleyen talep', value: String(pending), trend: pending > 0 ? 'bad' : 'neutral', note: pending > 0 ? 'onay bekliyor' : undefined },
    { label: 'Reddedilen', value: String(rejected) },
    {
      label: 'En çok kullanılan',
      value: top ? (LEAVE_TYPE_LABEL[top[0] as keyof typeof LEAVE_TYPE_LABEL] ?? top[0]) : '–',
      note: top ? `${top[1]} gün` : undefined,
    },
  ];
}

function taskTotals(rows: TaskReportRow[]) {
  const t = { created: 0, done: 0, doneLate: 0, open: 0, overdue: 0 };
  for (const r of rows) {
    t.created += r.created;
    t.done += r.done;
    t.doneLate += r.doneLate;
    t.open += r.open;
    t.overdue += r.overdue;
  }
  return { ...t, rate: t.created > 0 ? Math.round((t.done / t.created) * 1000) / 10 : null };
}

export function taskTiles(d: TaskReport, prev?: TaskReport): TileSpec[] {
  const t = taskTotals(d.byBranch.length ? d.byBranch : d.byAssignee);
  const p = prev ? taskTotals(prev.byBranch.length ? prev.byBranch : prev.byAssignee) : undefined;
  const pts = pointChange(t.rate, p?.rate);
  const ptsNum = t.rate !== null && p?.rate != null ? t.rate - p.rate : null;
  return [
    {
      label: 'Tamamlanma',
      value: t.rate === null ? '–' : fmtPct(t.rate),
      ...(pts ? { change: pts, trend: trendOf(ptsNum, true) } : {}),
      note: `${t.done} / ${t.created} görev`,
    },
    changeTile('Verilen görev', String(t.created), t.created, p?.created, null),
    { label: 'Geç tamamlanan', value: String(t.doneLate), trend: t.doneLate > 0 ? 'bad' : 'neutral' },
    { label: 'Açık', value: String(t.open) },
    changeTile('Süresi geçen', String(t.overdue), t.overdue, p?.overdue, false),
  ];
}

export interface Highlight {
  text: string;
  /** Kişi kartına bağlantı için. */
  membershipId?: string;
  tone: 'good' | 'warn' | 'crit' | 'info';
}

export function attendanceHighlights(d: AttendanceReport): Highlight[] {
  const out: Highlight[] = [];
  const planned = d.rows.filter((r) => r.plannedMinutes > 0);
  const under = [...planned].sort((a, b) => a.differenceMinutes - b.differenceMinutes)[0];
  if (under && under.differenceMinutes <= -60)
    out.push({ text: `${under.personName} planlanandan ${fmtDuration(-under.differenceMinutes)} az çalıştı.`, membershipId: under.membershipId, tone: 'crit' });
  const over = [...d.rows].sort((a, b) => b.differenceMinutes - a.differenceMinutes)[0];
  if (over && over.differenceMinutes >= 60)
    out.push({ text: `${over.personName} planın ${fmtDuration(over.differenceMinutes)} üstünde çalıştı; fazla mesaiye bakın.`, membershipId: over.membershipId, tone: 'warn' });
  const open = d.rows.filter((r) => r.openRecords > 0);
  if (open.length)
    out.push({
      text:
        open.length === 1
          ? `${open[0].personName} için çıkışı yapılmamış ${open[0].openRecords} kayıt var.`
          : `${open.length} kişide çıkışı yapılmamış kayıt var (${open.reduce((s, r) => s + r.openRecords, 0)} kayıt).`,
      membershipId: open.length === 1 ? open[0].membershipId : undefined,
      tone: 'warn',
    });
  const edited = d.rows.reduce((s, r) => s + r.editedRecords, 0);
  if (edited) out.push({ text: `${edited} giriş-çıkış kaydı elle düzeltildi.`, tone: 'info' });
  const noPlan = d.rows.filter((r) => r.plannedMinutes === 0 && r.workedMinutes > 0);
  if (noPlan.length) out.push({ text: `${noPlan.length} kişi vardiyası planlanmadan çalıştı.`, tone: 'info' });
  return out;
}

export function punctualityHighlights(d: PunctualityReport): Highlight[] {
  const out: Highlight[] = [];
  const late = [...d.rows].sort((a, b) => b.late - a.late || b.lateMinutes - a.lateMinutes)[0];
  if (late && late.late > 0)
    out.push({ text: `En çok geç kalan ${late.personName}: ${late.late} kez, toplam ${fmtDuration(late.lateMinutes)}.`, membershipId: late.membershipId, tone: 'crit' });
  const absent = [...d.rows].sort((a, b) => b.absent - a.absent)[0];
  if (absent && absent.absent > 0)
    out.push({ text: `${absent.personName} ${absent.absent} vardiyaya gelmedi.`, membershipId: absent.membershipId, tone: 'crit' });
  const early = [...d.rows].sort((a, b) => b.earlyLeave - a.earlyLeave)[0];
  if (early && early.earlyLeave > 0)
    out.push({ text: `${early.personName} ${early.earlyLeave} kez erken çıktı.`, membershipId: early.membershipId, tone: 'warn' });
  const perfect = d.rows.filter((r) => r.shifts >= 3 && r.late === 0 && r.absent === 0 && r.earlyLeave === 0);
  if (perfect.length)
    out.push({
      text: perfect.length === 1 ? `${perfect[0].personName} her vardiyaya zamanında geldi.` : `${perfect.length} kişi her vardiyaya zamanında geldi.`,
      membershipId: perfect.length === 1 ? perfect[0].membershipId : undefined,
      tone: 'good',
    });
  return out;
}

export function leaveHighlights(d: LeaveReport): Highlight[] {
  const out: Highlight[] = [];
  const top = [...d.rows].sort((a, b) => b.approvedTotal - a.approvedTotal)[0];
  if (top && top.approvedTotal > 0) out.push({ text: `En çok izin kullanan ${top.personName}: ${top.approvedTotal} gün.`, membershipId: top.membershipId, tone: 'info' });
  const pending = d.rows.filter((r) => r.pending > 0);
  if (pending.length)
    out.push({ text: `${pending.length} kişinin onay bekleyen izin talebi var.`, membershipId: pending.length === 1 ? pending[0].membershipId : undefined, tone: 'warn' });
  return out;
}

export function taskHighlights(rows: TaskReportRow[], groupBy: 'assignee' | 'branch'): Highlight[] {
  const out: Highlight[] = [];
  const named = rows.filter((r) => r.key);
  const low = named.filter((r) => r.created >= 3).sort((a, b) => a.completionRate - b.completionRate)[0];
  if (low && low.completionRate < 80)
    out.push({ text: `${low.name} görevlerin ${fmtPct(low.completionRate)} kadarını tamamladı.`, membershipId: groupBy === 'assignee' ? low.key! : undefined, tone: 'crit' });
  const overdue = [...named].sort((a, b) => b.overdue - a.overdue)[0];
  if (overdue && overdue.overdue > 0)
    out.push({ text: `${overdue.name}: süresi geçmiş ${overdue.overdue} görev.`, membershipId: groupBy === 'assignee' ? overdue.key! : undefined, tone: 'warn' });
  const best = named.filter((r) => r.created >= 3 && r.completionRate === 100 && r.doneLate === 0);
  if (best.length)
    out.push({
      text: best.length === 1 ? `${best[0].name} bütün görevleri zamanında bitirdi.` : `${best.length} ${groupBy === 'assignee' ? 'kişi' : 'şube'} bütün görevleri zamanında bitirdi.`,
      membershipId: best.length === 1 && groupBy === 'assignee' ? best[0].key! : undefined,
      tone: 'good',
    });
  return out;
}

/** Tablo sıralaması: sayılar büyükten, yazılar Türkçe abc. */
export function sortBy<T>(rows: T[], value: (r: T) => number | string | null, dir: 'asc' | 'desc'): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'tr') * sign;
  });
}
