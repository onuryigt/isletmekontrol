/**
 * Çalışma saatleri raporunun hesabı (saf mantık, 41. aşama).
 *
 * Altı sütun:
 *  - Tanımlı vardiya: planlanan vardiyaların toplam süresi.
 *  - Vardiyada geçen: girişten çıkışa geçen brüt süre.
 *  - Mola: kullanılan molaların toplamı.
 *  - Aktif çalışma: brüt süre eksi mola.
 *  - Vardiyayla sınırlı: çalışılan sürenin planlı vardiya saatlerine düşen
 *    kısmı (o saatlerdeki molalar düşülür). Erken giriş ve geç çıkış sayılmaz.
 *  - Fark: vardiyayla sınırlı eksi tanımlı vardiya. Eksi değer eksik çalışmadır.
 */
export interface Interval {
  start: Date;
  end: Date;
}
export interface WorkedRecord extends Interval {
  breaks: Interval[];
}
/** Bölümü bilinen çalışılmış kayıt. */
export interface DepartmentRecord extends WorkedRecord {
  departmentId: string | null;
}
export interface DepartmentHours {
  departmentId: string | null;
  departmentName: string | null;
  recordCount: number;
  presenceMinutes: number;
  breakMinutes: number;
  activeMinutes: number;
}
export interface WorkingHours {
  plannedMinutes: number;
  presenceMinutes: number;
  breakMinutes: number;
  activeMinutes: number;
  limitedMinutes: number;
  differenceMinutes: number;
}

const ms = (i: Interval) => Math.max(0, i.end.getTime() - i.start.getTime());
const minutes = (v: number) => Math.round(v / 60_000);

export function intersect(a: Interval, b: Interval): Interval | null {
  const start = a.start > b.start ? a.start : b.start;
  const end = a.end < b.end ? a.end : b.end;
  return end > start ? { start, end } : null;
}

export function workingHoursOf(shifts: readonly Interval[], records: readonly WorkedRecord[]): WorkingHours {
  let planned = 0;
  let presence = 0;
  let breaks = 0;
  let limited = 0;
  for (const s of shifts) planned += ms(s);
  for (const r of records) {
    presence += ms(r);
    for (const b of r.breaks) {
      const inside = intersect(b, r);
      if (inside) breaks += ms(inside);
    }
    for (const s of shifts) {
      const window = intersect(r, s);
      if (!window) continue;
      limited += ms(window);
      for (const b of r.breaks) {
        const cut = intersect(b, window);
        if (cut) limited -= ms(cut);
      }
    }
  }
  const out = {
    plannedMinutes: minutes(planned),
    presenceMinutes: minutes(presence),
    breakMinutes: minutes(breaks),
    activeMinutes: minutes(presence - breaks),
    limitedMinutes: minutes(Math.max(0, limited)),
  };
  return { ...out, differenceMinutes: out.limitedMinutes - out.plannedMinutes };
}

const byDepartmentName = (a: DepartmentHours, b: DepartmentHours) => Number(!a.departmentId) - Number(!b.departmentId) || (a.departmentName ?? '').localeCompare(b.departmentName ?? '', 'tr');

/**
 * Çalışılan süreyi bölümlere ayırır; ada göre sıralı, bölümsüz kayıtlar en sonda.
 * Dakikaya yuvarlama yığılmalı toplamdan yapılır: bölümler her zaman kişinin
 * toplamını verir (ayrı ayrı yuvarlansa saniyeler yüzünden bir iki dakika şaşardı).
 */
export function hoursByDepartment(records: readonly DepartmentRecord[], names: Map<string, string>): DepartmentHours[] {
  const groups = new Map<string | null, DepartmentRecord[]>();
  for (const r of records) {
    const list = groups.get(r.departmentId);
    if (list) list.push(r);
    else groups.set(r.departmentId, [r]);
  }
  const out = [...groups]
    .map(([departmentId, list]) => ({ departmentId, departmentName: departmentId ? (names.get(departmentId) ?? null) : null, recordCount: list.length, presenceMinutes: 0, breakMinutes: 0, activeMinutes: 0 }))
    .sort(byDepartmentName);
  const soFar: DepartmentRecord[] = [];
  let before = workingHoursOf([], []);
  for (const d of out) {
    soFar.push(...groups.get(d.departmentId)!);
    const after = workingHoursOf([], soFar);
    d.presenceMinutes = after.presenceMinutes - before.presenceMinutes;
    d.breakMinutes = after.breakMinutes - before.breakMinutes;
    d.activeMinutes = after.activeMinutes - before.activeMinutes;
    before = after;
  }
  return out;
}

/** Kişi satırlarının bölümlerini toplar: satırların toplamı raporun toplamıyla birebir tutar. */
export function sumDepartments(rows: readonly DepartmentHours[][]): (DepartmentHours & { people: number })[] {
  const out = new Map<string | null, DepartmentHours & { people: number }>();
  for (const d of rows.flat()) {
    const x = out.get(d.departmentId);
    if (!x) out.set(d.departmentId, { ...d, people: 1 });
    else {
      x.people += 1;
      x.recordCount += d.recordCount;
      x.presenceMinutes += d.presenceMinutes;
      x.breakMinutes += d.breakMinutes;
      x.activeMinutes += d.activeMinutes;
    }
  }
  return [...out.values()].sort(byDepartmentName);
}

export function sumWorkingHours(list: readonly WorkingHours[]): WorkingHours {
  const zero: WorkingHours = { plannedMinutes: 0, presenceMinutes: 0, breakMinutes: 0, activeMinutes: 0, limitedMinutes: 0, differenceMinutes: 0 };
  return list.reduce(
    (t, x) => ({
      plannedMinutes: t.plannedMinutes + x.plannedMinutes,
      presenceMinutes: t.presenceMinutes + x.presenceMinutes,
      breakMinutes: t.breakMinutes + x.breakMinutes,
      activeMinutes: t.activeMinutes + x.activeMinutes,
      limitedMinutes: t.limitedMinutes + x.limitedMinutes,
      differenceMinutes: t.differenceMinutes + x.differenceMinutes,
    }),
    zero,
  );
}
