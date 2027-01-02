/**
 * Puantaj (30. aşama): seçilen dönemde kişi × gün çalışma tablosu, fazla
 * mesai ve bordro özeti. Yetki: REPORT_VIEW. Puantaj tek bir işletme için
 * çıkar (fazla mesai ayarı işletme bazında); yalnızca yetkilinin kapsadığı
 * şubelerin kayıtları ve kapsadığı kişiler girer.
 *
 * Ayarlar (günlük/haftalık normal süre, hafta tatili, katsayılar, resmi
 * tatiller) işletmeyi düzenleme yetkisiyle (BUSINESS_UPDATE), kişiye özel
 * hafta tatili günü mesai düzeltme yetkisiyle (ATTENDANCE_MANAGE) değişir.
 */
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { CsvColumn, toCsv } from '../reports/csv';
import { dayStartIn, isValidTimeZone } from '../reports/period';
import { evaluateShift, recordsFrom } from '../reports/punctuality';
import { BREAK_SELECT, recordDurations } from '../workforce/breaks';
import { dayIn } from '../workforce/dates';
import { loadLeaveConfig, loadWeeklyOffMarks, workConditionsFor } from '../workforce/leave-data';
import { LEAVE_TYPE_KEYS } from '../workforce/leave-terms';
import { overtimeByDay } from '../workforce/overtime.service';
import { coversPerson, expandUnits } from '../workforce/workplace';
import {
  cellText,
  computeRange,
  DAY_MS,
  dayDate,
  daysBetween,
  DEFAULT_TIMESHEET_SETTINGS,
  isoDay,
  isoWeekday,
  MAX_TIMESHEET_DAYS,
  personTimesheet,
  TimesheetSettingsValue,
  TURKEY_FIXED_HOLIDAYS,
} from './timesheet';
import {
  AddHolidayDto,
  AddTurkeyHolidaysDto,
  SetRestDayDto,
  TimesheetQueryDto,
  TimesheetSettingsQueryDto,
  UpdateTimesheetSettingsDto,
} from './timesheet.dto';
import { PDF_MIME } from '../pdf/pdf';
import { timesheetFilename, timesheetPdf } from './timesheet-pdf';
import { buildXlsx, XlsxCell } from './xlsx';
import { awayFor } from '../workforce/leave-rules';

const PERM = 'REPORT_VIEW';
const MAX_HOLIDAYS_PER_ADD = 31;

export const WEEKDAY_LABEL = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const WEEKDAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const hours = (min: number) => Math.round((min / 60) * 100) / 100;

export interface ExportFile {
  filename: string;
  contentType: string;
  body: string | Buffer;
}

type SettingsRow = TimesheetSettingsValue & { businessId: string };

function settingsView(row: Partial<SettingsRow> | null): TimesheetSettingsValue {
  if (!row) return { ...DEFAULT_TIMESHEET_SETTINGS };
  return {
    dailyLimitMinutes: row.dailyLimitMinutes ?? null,
    weeklyLimitMinutes: row.weeklyLimitMinutes ?? null,
    weeklyRestDay: row.weeklyRestDay ?? null,
    overtimeRatePct: row.overtimeRatePct ?? DEFAULT_TIMESHEET_SETTINGS.overtimeRatePct,
    restDayRatePct: row.restDayRatePct ?? DEFAULT_TIMESHEET_SETTINGS.restDayRatePct,
    holidayRatePct: row.holidayRatePct ?? DEFAULT_TIMESHEET_SETTINGS.holidayRatePct,
  };
}

@Injectable()
export class TimesheetService {
  constructor(private readonly db: PrismaService) {}

  // ---------------------------------------------------------------------------
  // Puantaj
  // ---------------------------------------------------------------------------

  /**
   * `perm`: puantajı hangi yetkiyle okuyacağı. Puantaj ekranı REPORT_VIEW,
   * tahmini maaş (46. aşama) PAYROLL_VIEW ile okur; kapsam aynı kurala uyar.
   */
  async timesheet(access: Access, q: TimesheetQueryDto, now = new Date(), perm: string = PERM) {
    const where = access.branchWhere(perm);
    if (!where) throw new ForbiddenException('Puantajı görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const scopeRows = await tx.branch.findMany({
        where,
        include: { business: { select: { id: true, name: true, timezone: true, archivedAt: true } } },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      const businesses = [...new Map(scopeRows.map((b) => [b.businessId, { id: b.businessId, name: b.business.name, timezone: b.business.timezone, archived: !!b.business.archivedAt }])).values()];
      if (businesses.length === 0) throw new ForbiddenException('Puantajını görebileceğiniz bir işletme yok.');

      let businessId = q.businessId;
      if (!businessId && q.branchId) businessId = scopeRows.find((b) => b.id === q.branchId)?.businessId;
      if (!businessId) businessId = (businesses.find((b) => !b.archived) ?? businesses[0]).id;
      const business = businesses.find((b) => b.id === businessId);
      if (!business) {
        const exists = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
        if (!exists) throw new NotFoundException('İşletme bulunamadı.');
        throw new ForbiddenException('Bu işletmenin puantajını göremezsiniz.');
      }
      let branches = scopeRows.filter((b) => b.businessId === business.id);
      if (q.branchId) {
        const one = branches.find((b) => b.id === q.branchId);
        if (!one) {
          const exists = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
          if (!exists) throw new NotFoundException('Şube bulunamadı.');
          throw new ForbiddenException('Bu şubenin puantajını göremezsiniz.');
        }
        branches = [one];
      }
      const tz = isValidTimeZone(business.timezone) ? business.timezone : 'Europe/Istanbul';
      const { from, to } = this.period(q, tz, now);
      const ext = computeRange(from, to);
      const branchIds = branches.map((b) => b.id);
      const branchTz = new Map(branches.map((b) => [b.id, b.timezone && isValidTimeZone(b.timezone) ? b.timezone : tz]));

      // Şube saat dilimi işletmeninkinden farklı olabilir: bir gün pay bırakılır, gün sonra süzülür.
      const windowStart = new Date(dayStartIn(dayDate(ext.from), tz).getTime() - DAY_MS);
      const windowEnd = new Date(dayStartIn(new Date(dayDate(to).getTime() + DAY_MS), tz).getTime() + DAY_MS);
      const inExt = (d: string) => d >= ext.from && d <= ext.to;
      const inPeriod = (d: string) => d >= from && d <= to;

      const [settingsRow, holidayRows, restRows, records, shifts, allBranches, members] = await Promise.all([
        tx.timesheetSettings.findUnique({ where: { accountId_businessId: { accountId: access.accountId, businessId: business.id } } }),
        tx.businessHoliday.findMany({ where: { businessId: business.id, date: { gte: dayDate(ext.from), lte: dayDate(ext.to) } }, orderBy: { date: 'asc' } }),
        tx.memberRestDay.findMany({ where: { businessId: business.id } }),
        tx.attendanceRecord.findMany({
          where: {
            branchId: { in: branchIds },
            ...(q.membershipId ? { membershipId: q.membershipId } : {}),
            clockInAt: { gte: windowStart, lt: windowEnd },
          },
          include: { breaks: BREAK_SELECT },
          orderBy: { clockInAt: 'asc' },
        }),
        tx.shift.findMany({
          where: {
            branchId: { in: branchIds },
            ...(q.membershipId ? { membershipId: q.membershipId } : {}),
            startsAt: { gte: windowStart, lt: windowEnd },
          },
          select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true },
        }),
        tx.branch.findMany({ select: { id: true, businessId: true } }),
        tx.membership.findMany({
          where: q.membershipId ? { id: q.membershipId } : {},
          include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
        }),
      ]);
      if (q.membershipId && members.length === 0) throw new NotFoundException('Kişi bulunamadı.');

      const settings = settingsView(settingsRow);
      const holidays = new Map(holidayRows.map((h) => [isoDay(h.date), h.name]));
      const restOverride = new Map(restRows.map((r) => [r.membershipId, r.restDay]));

      // Kimler listede: yetkilinin kapsadığı, seçili şubelerde çalışan etkin kişiler
      // ve seçili şubelerde kaydı ya da vardiyası olan herkes.
      const scopeSet = new Set(branchIds);
      const active = new Set([...records.map((r) => r.membershipId), ...shifts.map((s) => s.membershipId)]);
      const people = members.filter((m) => {
        const wp = expandUnits(m.units, allBranches);
        if (!coversPerson(access, perm, wp)) return false;
        if (q.membershipId) return true;
        if (active.has(m.id)) return true;
        // Mesaisi kapalı kişi (39. aşama) beklenenler arasında sayılmaz; kaydı ya da vardiyası varsa yukarıda zaten gelir.
        return m.status === 'ACTIVE' && m.shiftEnabled && !wp.all && wp.branches.some((b) => scopeSet.has(b.id));
      });
      if (q.membershipId && people.length === 0) throw new ForbiddenException('Bu kişinin puantajını göremezsiniz.');
      const ids = people.map((p) => p.id);

      const [leaves, shiftRecords] = ids.length
        ? await Promise.all([
            tx.leaveRequest.findMany({
              where: { membershipId: { in: ids }, status: 'APPROVED', startDate: { lte: new Date(dayDate(ext.to).getTime() + 86_400_000) }, endDate: { gte: dayDate(ext.from) } },
              select: { membershipId: true, type: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
            }),
            // Devamsızlık için kişinin bütün şubelerdeki girişleri (başka şubede çalışmış olabilir).
            tx.attendanceRecord.findMany({
              where: { membershipId: { in: ids }, clockInAt: { gte: recordsFrom(windowStart), lt: windowEnd } },
              select: { membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true },
            }),
          ])
        : [[], []];

      const leaveByPerson = new Map<string, Map<string, string>>();
      // Saatlik izin günü izinli yapmaz: o gün çalışılmadıysa vardiyanın izinden kalan kısmına bakılır.
      const hourlyByPerson = new Map<string, Set<string>>();
      for (const l of [...leaves].sort((a, b) => Number(a.startMinute !== null) - Number(b.startMinute !== null))) {
        let m = leaveByPerson.get(l.membershipId);
        if (!m) leaveByPerson.set(l.membershipId, (m = new Map()));
        const s = isoDay(l.startDate) < ext.from ? ext.from : isoDay(l.startDate);
        const e = isoDay(l.endDate) > ext.to ? ext.to : isoDay(l.endDate);
        if (s > e) continue;
        for (const d of daysBetween(s, e)) if (!m.has(d)) {
          m.set(d, l.type);
          if (l.startMinute !== null) hourlyByPerson.set(l.membershipId, (hourlyByPerson.get(l.membershipId) ?? new Set()).add(d));
        }
      }

      const netByPerson = new Map<string, Map<string, number>>();
      const openByPerson = new Map<string, Set<string>>();
      for (const r of records) {
        const d = dayIn(r.clockInAt, branchTz.get(r.branchId) ?? tz);
        if (!inExt(d)) continue;
        let m = netByPerson.get(r.membershipId);
        if (!m) netByPerson.set(r.membershipId, (m = new Map()));
        m.set(d, (m.get(d) ?? 0) + recordDurations(r, now).netMinutes);
        // Açık ya da çıkışı eksik kapatılmış kayıt: puantajda düzeltilmesi gereken gün.
        if (!r.clockOutAt || r.clockOutMissing) {
          let o = openByPerson.get(r.membershipId);
          if (!o) openByPerson.set(r.membershipId, (o = new Set()));
          o.add(d);
        }
      }

      const absentByPerson = new Map<string, Set<string>>();
      const coveredDays: [string, string][] = [];
      // 46. aşama: gün gün planlı vardiya süresi (tahmini maaşın gün dökümü için).
      const plannedByPerson = new Map<string, Record<string, number>>();
      for (const sh of shifts) {
        const d = dayIn(sh.startsAt, branchTz.get(sh.branchId) ?? tz);
        if (!inPeriod(d)) continue;
        let pm = plannedByPerson.get(sh.membershipId);
        if (!pm) plannedByPerson.set(sh.membershipId, (pm = {}));
        pm[d] = (pm[d] ?? 0) + Math.max(0, Math.round((sh.endsAt.getTime() - sh.startsAt.getTime()) / 60_000));
        const res = evaluateShift(sh, shiftRecords, { graceMinutes: 0, now, onLeave: awayFor(leaves, sh, branchTz.get(sh.branchId) ?? tz) });
        if (res.outcome === 'ON_LEAVE') coveredDays.push([sh.membershipId, d]);
        if (res.outcome !== 'ABSENT') continue;
        let s = absentByPerson.get(sh.membershipId);
        if (!s) absentByPerson.set(sh.membershipId, (s = new Set()));
        s.add(d);
      }
      // Saatlik izin bir vardiyanın tamamını kaplıyorsa ve aynı gün gelinmeyen başka vardiya yoksa gün izinlidir.
      for (const [id, d] of coveredDays) if (!absentByPerson.get(id)?.has(d)) hourlyByPerson.get(id)?.delete(d);

      // 41. aşama: yöneticinin onayladığı ve onay bekleyen fazla mesai (bildirimden gelen).
      const declared = await overtimeByDay(tx, { membershipIds: people.map((m) => m.id), from, to });
      // 40. aşama: izin türünün ücretli/ücretsiz ayarı, değişken hafta tatili ve kişiye özel katsayı.
      const leaveConfig = await loadLeaveConfig(tx);
      const paidLeaveTypes = new Set(LEAVE_TYPE_KEYS.filter((t) => leaveConfig.types[t].paid));
      const offMarks = await loadWeeklyOffMarks(tx, ids, ext.from, ext.to);
      const conditions = await workConditionsFor(tx, ids, to, leaveConfig);
      const rows = people
        .map((m) => {
          const override = restOverride.get(m.id);
          const ot = declared.get(m.id);
          let approvedOvertimeMinutes = 0;
          let pendingOvertimeMinutes = 0;
          const overtimeDays: Record<string, { approved: number; pending: number }> = {};
          for (const [day, v] of ot ?? []) {
            approvedOvertimeMinutes += v.approved;
            pendingOvertimeMinutes += v.pending;
            overtimeDays[day] = v;
          }
          const restDay = override === undefined ? settings.weeklyRestDay : override === 0 ? null : override;
          const { cells, totals } = personTimesheet(
            {
              restDay,
              netByDay: netByPerson.get(m.id) ?? new Map(),
              openDays: openByPerson.get(m.id) ?? new Set(),
              leaveByDay: leaveByPerson.get(m.id) ?? new Map(),
              partialLeaveDays: hourlyByPerson.get(m.id),
              absentDays: absentByPerson.get(m.id) ?? new Set(),
              paidLeaveTypes,
              weeklyOffMarks: offMarks.get(m.id),
              overtimeRatePct: conditions.get(m.id)?.overtimeRatePct ?? null,
            },
            from,
            to,
            settings,
            holidays,
          );
          return {
            membershipId: m.id,
            personName: m.user.fullName,
            restDay,
            restDaySource: override === undefined ? ('business' as const) : ('person' as const),
            cells,
            totals,
            /** Kişiye özel fazla mesai katsayısı (çalışma koşulundan), yoksa null. */
            overtimeRatePct: conditions.get(m.id)?.overtimeRatePct ?? null,
            approvedOvertimeMinutes,
            pendingOvertimeMinutes,
            overtimeDays,
            plannedDays: plannedByPerson.get(m.id) ?? {},
          };
        })
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));

      const sum = (k: keyof (typeof rows)[number]['totals']) => rows.reduce((s, r) => s + (r.totals[k] as number), 0);
      return {
        business: { id: business.id, name: business.name },
        businesses: businesses.map((b) => ({ id: b.id, name: b.name })),
        from,
        to,
        timeZone: tz,
        branches: branches.map((b) => ({ id: b.id, name: b.name })),
        settings,
        days: daysBetween(from, to).map((d) => ({ day: d, weekday: isoWeekday(d), holiday: holidays.get(d) ?? null })),
        leaveTypes: Object.keys(LEAVE_TYPE_LABEL),
        paidLeaveTypes: [...paidLeaveTypes],
        rows,
        totals: {
          people: rows.length,
          workedDays: sum('workedDays'),
          netMinutes: sum('netMinutes'),
          regularMinutes: sum('regularMinutes'),
          overtimeMinutes: sum('overtimeMinutes'),
          restDayWorkMinutes: sum('restDayWorkMinutes'),
          holidayWorkMinutes: sum('holidayWorkMinutes'),
          leaveDays: sum('leaveDays'),
          paidLeaveDays: sum('paidLeaveDays'),
          unpaidLeaveDays: sum('unpaidLeaveDays'),
          absentDays: sum('absentDays'),
          weightedMinutes: sum('weightedMinutes'),
          approvedOvertimeMinutes: rows.reduce((t, r) => t + r.approvedOvertimeMinutes, 0),
          pendingOvertimeMinutes: rows.reduce((t, r) => t + r.pendingOvertimeMinutes, 0),
        },
      };
    });
  }

  /** Dönem: ay verilirse o ay; yoksa from/to; hiçbiri yoksa içinde bulunulan ay. */
  private period(q: TimesheetQueryDto, tz: string, now: Date): { from: string; to: string } {
    let from: string;
    let to: string;
    if (q.month) {
      from = `${q.month}-01`;
      const [y, m] = q.month.split('-').map(Number);
      to = isoDay(new Date(Date.UTC(y, m, 0)));
    } else if (q.from || q.to) {
      const today = dayIn(now, tz);
      to = q.to ?? today;
      from = q.from ?? `${to.slice(0, 7)}-01`;
    } else {
      const today = dayIn(now, tz);
      from = `${today.slice(0, 7)}-01`;
      const [y, m] = today.split('-').map(Number);
      to = isoDay(new Date(Date.UTC(y, m, 0)));
    }
    const f = dayDate(from);
    const t = dayDate(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime()) || isoDay(f) !== from || isoDay(t) !== to) {
      throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
    }
    if (t < f) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
    if ((t.getTime() - f.getTime()) / DAY_MS + 1 > MAX_TIMESHEET_DAYS) {
      throw new BadRequestException(tmsg('Puantaj aralığı en fazla {gun} gün olabilir.', { gun: MAX_TIMESHEET_DAYS }));
    }
    return { from, to };
  }

  // ---------------------------------------------------------------------------
  // Dışa aktarma
  // ---------------------------------------------------------------------------

  private summaryColumns(r: Awaited<ReturnType<TimesheetService['timesheet']>>) {
    type Row = (typeof r.rows)[number];
    const cols: { header: string; value: (x: Row) => string | number }[] = [
      { header: 'Kişi', value: (x) => x.personName },
      { header: 'Çalışılan gün', value: (x) => x.totals.workedDays },
      { header: 'Net çalışma (saat)', value: (x) => hours(x.totals.netMinutes) },
      { header: 'Normal (saat)', value: (x) => hours(x.totals.regularMinutes) },
      { header: 'Fazla mesai (saat)', value: (x) => hours(x.totals.overtimeMinutes) },
      { header: 'Onaylı fazla mesai (saat)', value: (x) => hours(x.approvedOvertimeMinutes) },
      { header: 'Onay bekleyen fazla mesai (saat)', value: (x) => hours(x.pendingOvertimeMinutes) },
      { header: 'Hafta tatili çalışması (saat)', value: (x) => hours(x.totals.restDayWorkMinutes) },
      { header: 'Resmi tatil çalışması (saat)', value: (x) => hours(x.totals.holidayWorkMinutes) },
      { header: 'Katsayılı toplam (saat)', value: (x) => hours(x.totals.weightedMinutes) },
      ...r.leaveTypes.map((t) => ({ header: `${LEAVE_TYPE_LABEL[t]} (gün)`, value: (x: Row) => x.totals.leaveDaysByType[t] ?? 0 })),
      { header: 'Ücretli izin (gün)', value: (x) => x.totals.paidLeaveDays },
      { header: 'Ücretsiz izin (gün)', value: (x) => x.totals.unpaidLeaveDays },
      { header: 'Devamsız (gün)', value: (x) => x.totals.absentDays },
      { header: 'Hafta tatili (gün)', value: (x) => x.totals.restDays },
      { header: 'Resmi tatil (gün)', value: (x) => x.totals.holidayDays },
      { header: 'Açık kayıt (gün)', value: (x) => x.totals.openDays },
    ];
    return cols;
  }

  private gridColumns(r: Awaited<ReturnType<TimesheetService['timesheet']>>) {
    type Row = (typeof r.rows)[number];
    return [
      { header: 'Kişi', value: (x: Row) => x.personName },
      ...r.days.map((d, i) => ({ header: `${d.day.slice(8, 10)} ${WEEKDAY_SHORT[d.weekday]}`, value: (x: Row) => cellText(x.cells[i]) })),
      { header: 'Net (saat)', value: (x: Row) => hours(x.totals.netMinutes) },
      { header: 'Fazla mesai (saat)', value: (x: Row) => hours(x.totals.overtimeMinutes) },
    ];
  }

  private baseName(r: Awaited<ReturnType<TimesheetService['timesheet']>>) {
    return `puantaj_${r.from}_${r.to}`;
  }

  async exportFile(r: Awaited<ReturnType<TimesheetService['timesheet']>>, format: 'csv' | 'csv-grid' | 'xlsx' | 'pdf', now = new Date()): Promise<ExportFile> {
    if (format === 'pdf') {
      return { filename: timesheetFilename(r), contentType: PDF_MIME, body: await timesheetPdf(r, now) };
    }
    if (format === 'csv') {
      const cols: CsvColumn<(typeof r.rows)[number]>[] = this.summaryColumns(r);
      return { filename: `${this.baseName(r)}_ozet.csv`, contentType: 'text/csv; charset=utf-8', body: toCsv(cols, r.rows) };
    }
    if (format === 'csv-grid') {
      const cols: CsvColumn<(typeof r.rows)[number]>[] = this.gridColumns(r);
      return { filename: `${this.baseName(r)}.csv`, contentType: 'text/csv; charset=utf-8', body: toCsv(cols, r.rows) };
    }
    const grid = this.gridColumns(r);
    const summary = this.summaryColumns(r);
    const s = r.settings;
    const pct = (v: number) => (v / 100).toLocaleString('tr-TR');
    const info: XlsxCell[][] = [
      ['Puantaj', ''],
      ['İşletme', r.business.name],
      ['Şubeler', r.branches.map((b) => b.name).join(', ')],
      ['Dönem', `${r.from} – ${r.to}`],
      ['Günlük normal çalışma', s.dailyLimitMinutes === null ? 'Sınır yok' : `${hours(s.dailyLimitMinutes)} saat`],
      ['Haftalık normal çalışma', s.weeklyLimitMinutes === null ? 'Sınır yok' : `${hours(s.weeklyLimitMinutes)} saat`],
      ['Hafta tatili (işletme)', s.weeklyRestDay ? WEEKDAY_LABEL[s.weeklyRestDay] : 'Yok'],
      ['Katsayılar', `Fazla mesai ${pct(s.overtimeRatePct)}, hafta tatili ${pct(s.restDayRatePct)}, resmi tatil ${pct(s.holidayRatePct)}`],
      [],
      ['Kısaltmalar', ''],
      ['7:30', 'Net çalışma (saat:dakika), ücretsiz molalar düşülmüş'],
      ['İ', 'Onaylı izin'],
      ['D', 'Devamsız: planlı vardiyasına gelmedi'],
      ['HT', 'Hafta tatili'],
      ['RT', 'Resmi tatil'],
      [],
      ['Resmi tatiller', ''],
      ...r.days.filter((d) => d.holiday).map((d) => [d.day, d.holiday] as XlsxCell[]),
    ];
    const body = buildXlsx([
      {
        name: 'Puantaj',
        rows: [grid.map((c) => c.header), ...r.rows.map((x) => grid.map((c) => c.value(x)))],
        freezeFirstColumn: true,
        widths: [24, ...r.days.map(() => 8), 11, 14],
      },
      {
        name: 'Bordro özeti',
        rows: [summary.map((c) => c.header), ...r.rows.map((x) => summary.map((c) => c.value(x)))],
        freezeFirstColumn: true,
        widths: [24, ...summary.slice(1).map(() => 16)],
      },
      { name: 'Bilgi', rows: info, widths: [26, 70] },
    ]);
    return {
      filename: `${this.baseName(r)}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body,
    };
  }

  // ---------------------------------------------------------------------------
  // Ayarlar
  // ---------------------------------------------------------------------------

  private assertSettingsViewer(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId) && !access.coversBusiness('BUSINESS_UPDATE', businessId)) {
      // Şube kapsamlı yönetici işletmeyi bütünüyle kapsamaz; işletmenin bir şubesini kapsıyorsa görebilir.
      const visible = access.visibleBusinessIds(PERM);
      if (!visible || (visible !== 'ALL' && !visible.includes(businessId))) {
        throw new ForbiddenException('Bu işletmenin puantaj ayarını göremezsiniz.');
      }
    }
  }

  private assertSettingsEditor(access: Access, businessId: string) {
    if (!access.coversBusiness('BUSINESS_UPDATE', businessId)) {
      throw new ForbiddenException('Bu işletmenin puantaj ayarını değiştirme yetkiniz yok.');
    }
  }

  private async liveBusiness(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  async getSettings(access: Access, q: TimesheetSettingsQueryDto) {
    this.assertSettingsViewer(access, q.businessId);
    return this.db.run(access, async (tx) => {
      await this.liveBusiness(tx, q.businessId);
      const [row, holidays, restDays] = await Promise.all([
        tx.timesheetSettings.findUnique({ where: { accountId_businessId: { accountId: access.accountId, businessId: q.businessId } } }),
        tx.businessHoliday.findMany({ where: { businessId: q.businessId }, orderBy: { date: 'asc' } }),
        tx.memberRestDay.findMany({ where: { businessId: q.businessId }, include: { membership: { select: { user: { select: { fullName: true } } } } } }),
      ]);
      return {
        businessId: q.businessId,
        settings: settingsView(row),
        isDefault: !row,
        canEdit: access.coversBusiness('BUSINESS_UPDATE', q.businessId),
        holidays: holidays.map((h) => ({ id: h.id, date: isoDay(h.date), name: h.name })),
        restDays: restDays
          .map((r) => ({ membershipId: r.membershipId, personName: r.membership.user.fullName, restDay: r.restDay }))
          .sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
      };
    });
  }

  async updateSettings(access: Access, dto: UpdateTimesheetSettingsDto) {
    this.assertSettingsEditor(access, dto.businessId);
    if (dto.dailyLimitMinutes === undefined || dto.weeklyLimitMinutes === undefined || dto.weeklyRestDay === undefined) {
      throw new BadRequestException('Günlük sınır, haftalık sınır ve hafta tatili gönderilmeli (sınır yoksa null).');
    }
    return this.db.run(access, async (tx) => {
      const b = await this.liveBusiness(tx, dto.businessId);
      if (b.archivedAt) throw new BadRequestException('Arşivdeki işletmenin ayarı değiştirilemez.');
      const key = { accountId_businessId: { accountId: access.accountId, businessId: dto.businessId } };
      const before = await tx.timesheetSettings.findUnique({ where: key });
      const data = {
        dailyLimitMinutes: dto.dailyLimitMinutes,
        weeklyLimitMinutes: dto.weeklyLimitMinutes,
        weeklyRestDay: dto.weeklyRestDay,
        overtimeRatePct: dto.overtimeRatePct ?? before?.overtimeRatePct ?? DEFAULT_TIMESHEET_SETTINGS.overtimeRatePct,
        restDayRatePct: dto.restDayRatePct ?? before?.restDayRatePct ?? DEFAULT_TIMESHEET_SETTINGS.restDayRatePct,
        holidayRatePct: dto.holidayRatePct ?? before?.holidayRatePct ?? DEFAULT_TIMESHEET_SETTINGS.holidayRatePct,
        updatedById: access.userId,
      };
      const row = await tx.timesheetSettings.upsert({
        where: key,
        create: { accountId: access.accountId, businessId: dto.businessId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'timesheet.settings_updated',
        entityType: 'Business',
        entityId: dto.businessId,
        meta: { before: settingsView(before), after: settingsView(row) },
      });
      return settingsView(row);
    });
  }

  async addHolidays(access: Access, dto: AddHolidayDto) {
    this.assertSettingsEditor(access, dto.businessId);
    const from = dto.from;
    const to = dto.to ?? dto.from;
    if (isoDay(dayDate(from)) !== from || isoDay(dayDate(to)) !== to) throw new BadRequestException('Tarih geçersiz.');
    if (to < from) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
    const days = daysBetween(from, to);
    if (days.length > MAX_HOLIDAYS_PER_ADD) throw new BadRequestException(tmsg('Bir seferde en fazla {gun} gün eklenebilir.', { gun: MAX_HOLIDAYS_PER_ADD }));
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tatilin adı boş olamaz.');
    return this.insertHolidays(access, dto.businessId, days.map((d) => ({ date: d, name })));
  }

  async addTurkeyHolidays(access: Access, dto: AddTurkeyHolidaysDto) {
    this.assertSettingsEditor(access, dto.businessId);
    return this.insertHolidays(
      access,
      dto.businessId,
      TURKEY_FIXED_HOLIDAYS.map((h) => ({ date: `${dto.year}-${h.monthDay}`, name: h.name })),
    );
  }

  /** Var olan günler atlanır (adı değişmez). */
  private async insertHolidays(access: Access, businessId: string, items: { date: string; name: string }[]) {
    return this.db.run(access, async (tx) => {
      const b = await this.liveBusiness(tx, businessId);
      if (b.archivedAt) throw new BadRequestException('Arşivdeki işletmeye tatil eklenemez.');
      const existing = await tx.businessHoliday.findMany({
        where: { businessId, date: { in: items.map((i) => dayDate(i.date)) } },
        select: { date: true },
      });
      const taken = new Set(existing.map((e) => isoDay(e.date)));
      const fresh = items.filter((i) => !taken.has(i.date));
      if (fresh.length) {
        await tx.businessHoliday.createMany({
          data: fresh.map((i) => ({ accountId: access.accountId, businessId, date: dayDate(i.date), name: i.name, createdById: access.userId })),
        });
        await audit(tx, access, {
          action: 'timesheet.holiday_added',
          entityType: 'Business',
          entityId: businessId,
          meta: { days: fresh.map((i) => i.date), name: [...new Set(fresh.map((i) => i.name))].join(', ') },
        });
      }
      return { added: fresh.length, skipped: items.length - fresh.length };
    });
  }

  async removeHoliday(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const h = await tx.businessHoliday.findUnique({ where: { id } });
      if (!h) throw new NotFoundException('Tatil günü bulunamadı.');
      this.assertSettingsEditor(access, h.businessId);
      await tx.businessHoliday.delete({ where: { id } });
      await audit(tx, access, {
        action: 'timesheet.holiday_removed',
        entityType: 'Business',
        entityId: h.businessId,
        meta: { day: isoDay(h.date), name: h.name },
      });
    });
  }

  async setRestDay(access: Access, dto: SetRestDayDto) {
    if (dto.restDay === undefined) throw new BadRequestException('restDay gönderilmeli (işletme ayarı için null).');
    return this.db.run(access, async (tx) => {
      const b = await this.liveBusiness(tx, dto.businessId);
      if (b.archivedAt) throw new BadRequestException('Arşivdeki işletmede değişiklik yapılamaz.');
      const m = await tx.membership.findUnique({ where: { id: dto.membershipId }, include: { units: { select: { businessId: true, branchId: true } } } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const allBranches = await tx.branch.findMany({ select: { id: true, businessId: true } });
      const wp = expandUnits(m.units, allBranches);
      const inBusiness = wp.branches.filter((br) => br.businessId === dto.businessId);
      const covers =
        access.scopeOf('ATTENDANCE_MANAGE') === 'ACCOUNT' ||
        (!wp.all && inBusiness.some((br) => access.coversBranch('ATTENDANCE_MANAGE', br)));
      if (!covers) throw new ForbiddenException('Bu kişinin hafta tatilini değiştirme yetkiniz yok.');
      if (!wp.all && inBusiness.length === 0) throw new ConflictException('Kişi bu işletmede çalışmıyor.');
      const key = { businessId_membershipId: { businessId: dto.businessId, membershipId: dto.membershipId } };
      const before = await tx.memberRestDay.findUnique({ where: key });
      if (dto.restDay === null) {
        if (before) await tx.memberRestDay.delete({ where: key });
      } else {
        await tx.memberRestDay.upsert({
          where: key,
          create: { accountId: access.accountId, businessId: dto.businessId, membershipId: dto.membershipId, restDay: dto.restDay, updatedById: access.userId },
          update: { restDay: dto.restDay, updatedById: access.userId },
        });
      }
      await audit(tx, access, {
        action: 'timesheet.rest_day_set',
        entityType: 'Membership',
        entityId: dto.membershipId,
        meta: { businessId: dto.businessId, before: before?.restDay ?? null, after: dto.restDay },
      });
      return { membershipId: dto.membershipId, restDay: dto.restDay };
    });
  }
}
