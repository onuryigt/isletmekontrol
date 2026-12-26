import { t, type Lang } from '../i18n/dictionary';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { dayStartIn } from '../reports/period';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { DAY, dayIn, parseDay } from './dates';
import { ShiftListQueryDto, WorkingHoursQueryDto } from './phase41.dto';
import { clockText } from './second-confirm';
import { branchFilter, visibility } from './workplace';
import { DepartmentHours, hoursByDepartment, sumDepartments, sumWorkingHours, WorkedRecord, WorkingHours, workingHoursOf, Interval } from './working-hours';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV = 'text/csv; charset=utf-8';
const DEFAULT_TZ = 'Europe/Istanbul';
const hours = (m: number) => Math.round((m / 60) * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export interface ListFile {
  filename: string;
  contentType: string;
  body: string | Buffer;
}

type Period = { from: string; to: string; start: Date; end: Date; timeZone: string; days: string[] };

/**
 * Çalışma saatleri raporu (altı sütun, kişi bazında) ve vardiya listesi
 * (haftalık / aylık, Excel ve yazdırma görünümü için). 41. aşama.
 */
@Injectable()
export class WorkingHoursService {
  constructor(private readonly db: PrismaService) {}

  private async period(tx: Tx, q: { from?: string; to?: string; branchId?: string }, maxDays: number, branchIds: string[] | 'ALL' | null): Promise<Period> {
    const branch = await tx.branch.findFirst({
      where: q.branchId ? { id: q.branchId } : branchIds && branchIds !== 'ALL' ? { id: { in: branchIds } } : {},
      orderBy: { createdAt: 'asc' },
      select: { timezone: true, business: { select: { timezone: true } } },
    });
    const timeZone = branch?.timezone ?? branch?.business.timezone ?? DEFAULT_TZ;
    const today = dayIn(new Date(), timeZone);
    const from = q.from ?? `${today.slice(0, 8)}01`;
    const to = q.to ?? today;
    const f = parseDay(from);
    const t = parseDay(to);
    if (!f || !t) throw new BadRequestException('Tarih biçimi geçersiz.');
    if (t < f) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
    const count = Math.round((t.getTime() - f.getTime()) / DAY) + 1;
    if (count > maxDays) throw new BadRequestException(tmsg('En fazla {gun} günlük dönem seçilebilir.', { gun: maxDays }));
    const days = Array.from({ length: count }, (_, i) => iso(new Date(f.getTime() + i * DAY)));
    return { from, to, timeZone, days, start: dayStartIn(f, timeZone), end: dayStartIn(new Date(t.getTime() + DAY), timeZone) };
  }

  private async people(tx: Tx, ids: string[]) {
    const rows = ids.length
      ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, roleId: true, role: { select: { name: true } }, user: { select: { fullName: true } } } })
      : [];
    return new Map(rows.map((m) => [m.id, { name: m.user.fullName, roleId: m.roleId, roleName: m.role.name }]));
  }

  // ---------------------------------------------------------------------------
  // Çalışma saatleri raporu
  // ---------------------------------------------------------------------------

  /**
   * `opts.branchIds` (kapatma turu, 51): rapor aboneliğinin şube kapsamı; verilirse
   * yalnız bu şubelerin vardiya ve kayıtları sayılır (yetki süzgecine ek olarak).
   */
  async report(access: Access, q: WorkingHoursQueryDto, opts: { branchIds?: string[] } = {}) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'REPORT_VIEW');
      if (vis.kind === 'none') throw new ForbiddenException('Raporları görme yetkiniz yok.');
      const scope = vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!;
      const p = await this.period(tx, q, 93, vis.kind === 'branches' ? vis.branchIds : null);
      const filter = [scope, q.branchId ? { branchId: q.branchId } : {}, q.membershipId ? { membershipId: q.membershipId } : {}, opts.branchIds ? { branchId: { in: opts.branchIds } } : {}];
      const [shifts, records] = await Promise.all([
        tx.shift.findMany({
          where: { AND: [{ startsAt: { gte: p.start, lt: p.end } }, ...filter] },
          select: { membershipId: true, branchId: true, startsAt: true, endsAt: true },
          take: 20000,
        }),
        tx.attendanceRecord.findMany({
          where: { AND: [{ clockInAt: { gte: p.start, lt: p.end } }, { clockOutAt: { not: null } }, ...filter] },
          select: { membershipId: true, branchId: true, departmentId: true, clockInAt: true, clockOutAt: true, breaks: { where: { endedAt: { not: null } }, select: { startedAt: true, endedAt: true } } },
          take: 20000,
        }),
      ]);
      const ids = [...new Set([...shifts.map((s) => s.membershipId), ...records.map((r) => r.membershipId)])];
      const people = await this.people(tx, ids);
      const branchIds = [...new Set([...shifts.map((s) => s.branchId), ...records.map((r) => r.branchId)])];
      const branches = branchIds.length ? await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : [];
      const branchName = new Map(branches.map((b) => [b.id, b.name]));

      // Hiç bölüm seçilmemişse dağılım boş döner.
      const departmentIds = [...new Set(records.flatMap((r) => r.departmentId ?? []))];
      const departmentName = new Map(
        departmentIds.length ? (await tx.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true } })).map((d) => [d.id, d.name]) : [],
      );

      const rows = [];
      for (const id of ids) {
        const person = people.get(id);
        if (!person || (q.roleId && person.roleId !== q.roleId)) continue;
        const myShifts = shifts.filter((s) => s.membershipId === id);
        const myRecords = records.filter((r) => r.membershipId === id);
        const byDay = new Map<string, { shifts: Interval[]; records: WorkedRecord[] }>();
        const slot = (day: string) => byDay.get(day) ?? byDay.set(day, { shifts: [], records: [] }).get(day)!;
        for (const s of myShifts) slot(dayIn(s.startsAt, p.timeZone)).shifts.push({ start: s.startsAt, end: s.endsAt });
        for (const r of myRecords) {
          slot(dayIn(r.clockInAt, p.timeZone)).records.push({ start: r.clockInAt, end: r.clockOutAt!, breaks: r.breaks.map((b) => ({ start: b.startedAt, end: b.endedAt! })) });
        }
        // Gece yarısını aşan kayıt bir önceki günün vardiyasına denk gelebilir: toplam kişi bazında hesaplanır.
        const worked = myRecords.map((r) => ({ departmentId: r.departmentId, start: r.clockInAt, end: r.clockOutAt!, breaks: r.breaks.map((b) => ({ start: b.startedAt, end: b.endedAt! })) }));
        const all = workingHoursOf(
          myShifts.map((s) => ({ start: s.startsAt, end: s.endsAt })),
          worked,
        );
        const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, shiftCount: v.shifts.length, recordCount: v.records.length, ...workingHoursOf(v.shifts, v.records) }));
        rows.push({
          membershipId: id,
          personName: person.name,
          roleId: person.roleId,
          roleName: person.roleName,
          branchNames: [...new Set([...myShifts, ...myRecords].map((x) => branchName.get(x.branchId) ?? ''))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr')),
          shiftCount: myShifts.length,
          workedDays: new Set(myRecords.map((r) => dayIn(r.clockInAt, p.timeZone))).size,
          missedShifts: days.filter((d) => d.shiftCount > 0 && d.recordCount === 0).length,
          ...all,
          /** Çalışılan sürenin bölümlere dağılımı; dönemde hiç bölüm seçilmediyse boş. */
          departments: departmentIds.length ? hoursByDepartment(worked, departmentName) : [],
          days,
        });
      }
      rows.sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      const roles = [...new Map(rows.map((r) => [r.roleId, r.roleName])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      return {
        from: p.from,
        to: p.to,
        timeZone: p.timeZone,
        scope: vis.kind === 'own' ? ('own' as const) : ('branches' as const),
        roles,
        rows,
        departments: sumDepartments(rows.map((r) => r.departments)),
        totals: { people: rows.length, shiftCount: rows.reduce((s, r) => s + r.shiftCount, 0), missedShifts: rows.reduce((s, r) => s + r.missedShifts, 0), ...sumWorkingHours(rows) },
      };
    });
  }

  reportFile(r: Awaited<ReturnType<WorkingHoursService['report']>>, format: 'csv' | 'xlsx', lang: Lang = 'tr'): ListFile {
    type Row = (typeof r.rows)[number];
    const cols: CsvColumn<Row>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      { header: t(lang, 'Rol'), value: (x) => x.roleName },
      { header: t(lang, 'Şube'), value: (x) => x.branchNames.join(', ') },
      { header: t(lang, 'Vardiya sayısı'), value: (x) => x.shiftCount },
      { header: t(lang, 'Çalışılan gün'), value: (x) => x.workedDays },
      { header: t(lang, 'Gelinmeyen vardiya günü'), value: (x) => x.missedShifts },
      { header: t(lang, 'Tanımlı vardiya (saat)'), value: (x) => hours(x.plannedMinutes) },
      { header: t(lang, 'Vardiyada geçen (saat)'), value: (x) => hours(x.presenceMinutes) },
      { header: t(lang, 'Mola (saat)'), value: (x) => hours(x.breakMinutes) },
      { header: t(lang, 'Aktif çalışma (saat)'), value: (x) => hours(x.activeMinutes) },
      { header: t(lang, 'Vardiyayla sınırlı (saat)'), value: (x) => hours(x.limitedMinutes) },
      { header: t(lang, 'Fark (saat)'), value: (x) => hours(x.differenceMinutes) },
    ];
    const base = `calisma-saatleri_${r.from}_${r.to}`;
    if (format === 'csv') return { filename: `${base}.csv`, contentType: CSV, body: toCsv(cols, r.rows) };
    const cell = (v: ReturnType<CsvColumn<Row>['value']>): XlsxCell => (v instanceof Date ? v.toISOString() : typeof v === 'boolean' ? (v ? t(lang, 'Evet') : t(lang, 'Hayır')) : v);
    const daily: XlsxCell[][] = [[t(lang, 'Kişi'), t(lang, 'Gün'), t(lang, 'Tanımlı vardiya (saat)'), t(lang, 'Vardiyada geçen (saat)'), t(lang, 'Mola (saat)'), t(lang, 'Aktif çalışma (saat)'), t(lang, 'Vardiyayla sınırlı (saat)'), t(lang, 'Fark (saat)')]];
    for (const x of r.rows) for (const d of x.days) daily.push([x.personName, d.day, hours(d.plannedMinutes), hours(d.presenceMinutes), hours(d.breakMinutes), hours(d.activeMinutes), hours(d.limitedMinutes), hours(d.differenceMinutes)]);
    const byDepartment: XlsxCell[][] = [[t(lang, 'Kişi'), t(lang, 'Çalışma bölümü'), t(lang, 'Kayıt sayısı'), t(lang, 'Vardiyada geçen (saat)'), t(lang, 'Mola (saat)'), t(lang, 'Aktif çalışma (saat)')]];
    const share = (name: string, d: DepartmentHours): XlsxCell[] => [name, d.departmentName ?? t(lang, 'Bölümsüz'), d.recordCount, hours(d.presenceMinutes), hours(d.breakMinutes), hours(d.activeMinutes)];
    for (const x of r.rows) for (const d of x.departments) byDepartment.push(share(x.personName, d));
    for (const d of r.departments) byDepartment.push(share(t(lang, 'Toplam'), d));
    const info: XlsxCell[][] = [
      [t(lang, 'Çalışma saatleri raporu'), ''],
      [t(lang, 'Dönem'), `${r.from} – ${r.to}`],
      [],
      [t(lang, 'Tanımlı vardiya'), t(lang, 'Planlanan vardiyaların toplam süresi')],
      [t(lang, 'Vardiyada geçen'), t(lang, 'Girişten çıkışa geçen brüt süre')],
      [t(lang, 'Mola'), t(lang, 'Kullanılan molaların toplamı')],
      [t(lang, 'Aktif çalışma'), t(lang, 'Brüt süre eksi mola')],
      [t(lang, 'Vardiyayla sınırlı'), t(lang, 'Çalışılan sürenin planlı vardiya saatlerine düşen kısmı; erken giriş ve geç çıkış sayılmaz')],
      [t(lang, 'Fark'), t(lang, 'Vardiyayla sınırlı eksi tanımlı vardiya; eksi değer eksik çalışmadır')],
    ];
    return {
      filename: `${base}.xlsx`,
      contentType: XLSX,
      body: buildXlsx([
        { name: t(lang, 'Kişi bazında'), rows: [cols.map((c) => c.header), ...r.rows.map((x) => cols.map((c) => cell(c.value(x))))], freezeFirstColumn: true, widths: [24, 18, 22, ...cols.slice(3).map(() => 16)] },
        { name: t(lang, 'Gün gün'), rows: daily, freezeFirstColumn: true, widths: [24, 12, 18, 18, 12, 18, 20, 12] },
        ...(r.departments.length ? [{ name: t(lang, 'Bölüm bazında'), rows: byDepartment, freezeFirstColumn: true, widths: [24, 22, 14, 18, 12, 18] }] : []),
        { name: t(lang, 'Bilgi'), rows: info, widths: [22, 80] },
      ]),
    };
  }

  // ---------------------------------------------------------------------------
  // Vardiya listesi (haftalık / aylık)
  // ---------------------------------------------------------------------------

  async shiftList(access: Access, q: ShiftListQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_VIEW');
      if (vis.kind === 'none') throw new ForbiddenException('Vardiyaları görme yetkiniz yok.');
      const scope = vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!;
      const p = await this.period(tx, q, 62, vis.kind === 'branches' ? vis.branchIds : null);
      const shifts = await tx.shift.findMany({
        where: { AND: [{ startsAt: { gte: p.start, lt: p.end } }, scope, q.branchId ? { branchId: q.branchId } : {}] },
        select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, note: true, branch: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
        take: 20000,
      });
      const people = await this.people(tx, [...new Set(shifts.map((s) => s.membershipId))]);
      const branchCount = new Set(shifts.map((s) => s.branchId)).size;
      const byPerson = new Map<string, typeof shifts>();
      for (const s of shifts) byPerson.set(s.membershipId, [...(byPerson.get(s.membershipId) ?? []), s]);
      type Cell = { text: string; minutes: number; items: { startsAt: Date; endsAt: Date; branchName: string; note: string | null }[] };
      const rows: { membershipId: string; personName: string; roleId: string; roleName: string; shiftCount: number; totalMinutes: number; cells: Record<string, Cell> }[] = [];
      for (const [id, list] of byPerson) {
        const person = people.get(id);
        if (!person || (q.roleId && person.roleId !== q.roleId)) continue;
        const cells: Record<string, Cell> = {};
        for (const s of list) {
          const day = dayIn(s.startsAt, p.timeZone);
          const c = (cells[day] ??= { text: '', minutes: 0, items: [] });
          c.items.push({ startsAt: s.startsAt, endsAt: s.endsAt, branchName: s.branch.name, note: s.note });
          c.minutes += Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
          const label = `${clockText(s.startsAt, p.timeZone)}–${clockText(s.endsAt, p.timeZone)}${branchCount > 1 ? ` (${s.branch.name})` : ''}`;
          c.text = c.text ? `${c.text}, ${label}` : label;
        }
        rows.push({
          membershipId: id,
          personName: person.name,
          roleId: person.roleId,
          roleName: person.roleName,
          shiftCount: list.length,
          totalMinutes: Object.values(cells).reduce((s, c) => s + c.minutes, 0),
          cells,
        });
      }
      rows.sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      const found = q.branchId ? await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true, businessId: true, name: true, business: { select: { name: true } } } }) : null;
      // Kapsam dışındaki şubenin adı başlıkta yazılmaz; olmayan şube gibi davranılır.
      const units = access.directUnits();
      const worksThere = !!found && (units.branchIds.includes(found.id) || units.businessIds.includes(found.businessId));
      const branch = found && (shifts.length > 0 || worksThere || ['SHIFT_VIEW', 'BRANCH_VIEW'].some((p) => access.coversBranch(p, found))) ? found : null;
      const dayTotals = Object.fromEntries(p.days.map((d) => [d, { people: rows.filter((r) => r.cells[d]).length, minutes: rows.reduce((s, r) => s + (r.cells[d]?.minutes ?? 0), 0) }]));
      return {
        from: p.from,
        to: p.to,
        timeZone: p.timeZone,
        days: p.days,
        title: branch ? `${branch.business.name} · ${branch.name}` : 'Tüm şubeler',
        roles: [...new Map(rows.map((r) => [r.roleId, r.roleName])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
        rows,
        dayTotals,
        totals: { people: rows.length, shiftCount: rows.reduce((s, r) => s + r.shiftCount, 0), totalMinutes: rows.reduce((s, r) => s + r.totalMinutes, 0) },
      };
    });
  }

  shiftListFile(r: Awaited<ReturnType<WorkingHoursService['shiftList']>>, format: 'csv' | 'xlsx', lang: Lang = 'tr'): ListFile {
    type Row = (typeof r.rows)[number];
    const dayHeader = (d: string) => {
      const date = parseDay(d)!;
      return `${d.slice(8, 10)}.${d.slice(5, 7)} ${[t(lang, 'Paz'), t(lang, 'Pzt'), t(lang, 'Sal'), t(lang, 'Çar'), t(lang, 'Per'), t(lang, 'Cum'), t(lang, 'Cmt')][date.getUTCDay()]}`;
    };
    const cols: CsvColumn<Row>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      { header: t(lang, 'Rol'), value: (x) => x.roleName },
      ...r.days.map((d) => ({ header: dayHeader(d), value: (x: Row) => x.cells[d]?.text ?? '' })),
      { header: t(lang, 'Vardiya sayısı'), value: (x) => x.shiftCount },
      { header: t(lang, 'Toplam (saat)'), value: (x) => hours(x.totalMinutes) },
    ];
    const base = `vardiya-listesi_${r.from}_${r.to}`;
    if (format === 'csv') return { filename: `${base}.csv`, contentType: CSV, body: toCsv(cols, r.rows) };
    const total: XlsxCell[] = [t(lang, 'Günlük toplam (saat)'), '', ...r.days.map((d) => hours(r.dayTotals[d].minutes)), r.totals.shiftCount, hours(r.totals.totalMinutes)];
    const people: XlsxCell[] = [t(lang, 'Çalışan kişi'), '', ...r.days.map((d) => r.dayTotals[d].people), '', ''];
    return {
      filename: `${base}.xlsx`,
      contentType: XLSX,
      body: buildXlsx([
        {
          name: t(lang, 'Vardiya listesi'),
          rows: [cols.map((c) => c.header), ...r.rows.map((x) => cols.map((c) => c.value(x) as XlsxCell)), people, total],
          freezeFirstColumn: true,
          widths: [24, 18, ...r.days.map(() => 16), 14, 14],
        },
        { name: t(lang, 'Bilgi'), rows: [[t(lang, 'Vardiya listesi'), ''], [t(lang, 'Kapsam'), r.title], [t(lang, 'Dönem'), `${r.from} – ${r.to}`], [t(lang, 'Saat dilimi'), r.timeZone]], widths: [18, 50] },
      ]),
    };
  }
}
