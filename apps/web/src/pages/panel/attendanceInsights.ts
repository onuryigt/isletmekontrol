/**
 * Giriş-çıkış ekranının saf hesapları: hazır aralıklar, geç giriş / erken
 * çıkış özetleri, süzgeç, güne göre gruplar ve kişi toplamları.
 */
import type { AttendanceRecord, MissedShift } from '../../api/types';
import { addDays, dayKey, fmtLongDay, startOfWeek } from '../../lib/format';
import { t, tx } from '../../i18n';

export type AttendancePreset = 'today' | 'yesterday' | 'last-7' | 'this-week' | 'last-week' | 'this-month' | 'last-month';
export const ATTENDANCE_PRESETS: { value: AttendancePreset; label: string }[] = [
  { value: 'today', label: tx('Bugün') },
  { value: 'yesterday', label: tx('Dün') },
  { value: 'last-7', label: tx('Son 7 gün') },
  { value: 'this-week', label: tx('Bu hafta') },
  { value: 'last-week', label: tx('Geçen hafta') },
  { value: 'this-month', label: tx('Bu ay') },
  { value: 'last-month', label: tx('Geçen ay') },
];

export function attendancePreset(p: AttendancePreset, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (p) {
    case 'today':
      return { from: dayKey(today), to: dayKey(today) };
    case 'yesterday':
      return { from: dayKey(addDays(today, -1)), to: dayKey(addDays(today, -1)) };
    case 'last-7':
      return { from: dayKey(addDays(today, -6)), to: dayKey(today) };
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
  }
}

/** Seçili aralık hazır aralıklardan hangisine denk geliyor (ilk eşleşen). */
export function activeAttendancePreset(range: { from: string; to: string }, now = new Date()): AttendancePreset | null {
  for (const p of ATTENDANCE_PRESETS) {
    const r = attendancePreset(p.value, now);
    if (r.from === range.from && r.to === range.to) return p.value;
  }
  return null;
}

export interface PlanStats {
  /** Vardiyasıyla eşleşen kayıt sayısı. */
  planned: number;
  unplanned: number;
  late: number;
  lateMinutes: number;
  early: number;
  earlyMinutes: number;
  /** Vardiyaya giriş yapanlardan zamanında gelenlerin oranı (%). */
  onTimeRate: number | null;
}

/** Vardiyanın ilk kaydı geç girişi taşıdığından her vardiya bir kez sayılır. */
export function planStats(list: AttendanceRecord[]): PlanStats {
  const withPlan = list.filter((r) => r.plan);
  const shifts = new Set(withPlan.map((r) => r.plan!.shiftId));
  const late = withPlan.filter((r) => r.plan!.lateMinutes > 0);
  const early = withPlan.filter((r) => r.plan!.earlyLeaveMinutes > 0);
  return {
    planned: withPlan.length,
    unplanned: list.length - withPlan.length,
    late: late.length,
    lateMinutes: late.reduce((a, r) => a + r.plan!.lateMinutes, 0),
    early: early.length,
    earlyMinutes: early.reduce((a, r) => a + r.plan!.earlyLeaveMinutes, 0),
    onTimeRate: shifts.size ? Math.round(((shifts.size - late.length) / shifts.size) * 100) : null,
  };
}

export type RecordKind = 'ALL' | 'LATE' | 'EARLY' | 'UNPLANNED' | 'MANUAL' | 'MISSING';
export const RECORD_KINDS: { value: RecordKind; label: string }[] = [
  { value: 'ALL', label: tx('Hepsi') },
  { value: 'LATE', label: tx('Geç giriş') },
  { value: 'EARLY', label: tx('Erken çıkış') },
  { value: 'UNPLANNED', label: tx('Vardiyasız') },
  { value: 'MANUAL', label: tx('Elle / düzeltilen') },
  { value: 'MISSING', label: tx('Çıkış yok') },
];

const fold = (s: string) => s.toLocaleLowerCase('tr-TR');

export function filterRecords(list: AttendanceRecord[], f: { q: string; kind: RecordKind }, isMissing: (r: AttendanceRecord) => boolean): AttendanceRecord[] {
  const q = fold(f.q.trim());
  return list.filter((r) => {
    if (q && !fold(r.personName).includes(q) && !fold(r.branchName).includes(q)) return false;
    switch (f.kind) {
      case 'LATE':
        return (r.plan?.lateMinutes ?? 0) > 0;
      case 'EARLY':
        return (r.plan?.earlyLeaveMinutes ?? 0) > 0;
      case 'UNPLANNED':
        // Alan yoksa (eski sunucu) vardiya bilgisi bilinmiyor: süzgeçte gösterme.
        return r.plan === null;
      case 'MANUAL':
        return r.source === 'MANAGER' || r.edited;
      case 'MISSING':
        return isMissing(r);
      default:
        return true;
    }
  });
}

/** Kayıtlar giriş gününe göre; en yeni gün başta. Gün başlığı için toplam net süre. */
export function groupByDay(list: AttendanceRecord[]): { day: string; label: string; records: AttendanceRecord[]; netMinutes: number; people: number }[] {
  const map = new Map<string, AttendanceRecord[]>();
  for (const r of list) {
    const k = dayKey(new Date(r.clockInAt));
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, records]) => ({
      day,
      label: fmtLongDay(`${day}T12:00:00`),
      records: records.sort((a, b) => Date.parse(a.clockInAt) - Date.parse(b.clockInAt)),
      netMinutes: records.reduce((a, r) => a + (r.clockOutAt && !r.missingClockOut ? r.netMinutes : 0), 0),
      people: new Set(records.map((r) => r.membershipId)).size,
    }));
}

export interface PersonTotal {
  membershipId: string;
  name: string;
  days: number;
  minutes: number;
  late: number;
  lateMinutes: number;
  early: number;
  absent: number;
}

/** Kişi toplamları: kapanmış kayıtların net süresi, geç giriş, erken çıkış, gelmediği vardiya. */
export function personTotals(list: AttendanceRecord[], missed: MissedShift[] = []): PersonTotal[] {
  const m = new Map<string, PersonTotal & { dayKeys: Set<string> }>();
  const row = (id: string, name: string) => {
    let t = m.get(id);
    if (!t) {
      t = { membershipId: id, name, days: 0, minutes: 0, late: 0, lateMinutes: 0, early: 0, absent: 0, dayKeys: new Set() };
      m.set(id, t);
    }
    return t;
  };
  for (const r of list) {
    const t = row(r.membershipId, r.personName);
    if ((r.plan?.lateMinutes ?? 0) > 0) {
      t.late++;
      t.lateMinutes += r.plan!.lateMinutes;
    }
    if ((r.plan?.earlyLeaveMinutes ?? 0) > 0) t.early++;
    if (!r.clockOutAt || r.missingClockOut) continue;
    // Net süre: ücretsiz molalar düşülür.
    t.minutes += r.netMinutes;
    t.dayKeys.add(dayKey(new Date(r.clockInAt)));
  }
  for (const s of missed) if (s.state === 'ABSENT') row(s.membershipId, s.personName).absent++;
  return [...m.values()]
    .map(({ dayKeys, ...t }) => ({ ...t, days: dayKeys.size }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** "12 dk", "1 sa 5 dk" (kısa). */
export function minutesText(min: number): string {
  if (min < 60) return t('{n} dk', { n: min });
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? t('{saat} sa {dakika} dk', { saat: h, dakika: m }) : t('{n} sa', { n: h });
}

/** Kayıtlarda geçen roller (ada göre sıralı): rol süzgecinin seçenekleri. */
export function rolesIn(records: { roleId?: string; roleName?: string }[]): { id: string; name: string }[] {
  const map = new Map<string, string>();
  for (const r of records) if (r.roleId && r.roleName) map.set(r.roleId, r.roleName);
  return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}
