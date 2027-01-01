import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { dayIn, DAY } from './dates';
import { loadHolidays, loadPeopleBase, loadWeeklyOffMarks } from './leave-data';
import { durationText } from './overtime.service';
import { MISSING_CLOCK_OUT_HOURS } from './open-record';
import { YEAR_LIMIT_MINUTES, yearOvertime, yearReadFrom, YearLevel } from './overtime-year';
import { activeBranches, coversPerson, expandUnits } from './workplace';

const PERM = 'ATTENDANCE_VIEW';
const RANK: Record<YearLevel, number> = { OVER: 0, NEAR: 1, PACE: 2, OK: 3 };
const tr = (key: string, vars: Record<string, string>) => t(currentLanguage(), key, vars);
const TZ = 'Europe/Istanbul';

/** Kişi başına yıllık yasal fazla mesai sınırı: kim aştı, kim yaklaştı. */
@Injectable()
export class OvertimeYearService {
  constructor(private readonly db: PrismaService) {}

  async year(access: Access, q: { year?: number; branchId?: string; membershipId?: string; membershipIds?: string[] }, now = new Date()) {
    const scope = access.scopeOf(PERM);
    if (!scope) throw new ForbiddenException('Fazla mesai kayıtlarını görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const today = dayIn(now, TZ);
      const thisYear = Number(today.slice(0, 4));
      const year = q.year ?? thisYear;
      if (year > thisYear || year < thisYear - 1) throw new BadRequestException('Yalnızca bu yıl ve geçen yıl görülebilir.');
      const empty = { year, currentYear: thisYear, limitMinutes: YEAR_LIMIT_MINUTES, people: 0, rows: [] };

      const [branches, members] = await Promise.all([
        activeBranches(tx),
        tx.membership.findMany({
          where: { status: 'ACTIVE', ...(scope === 'OWN' ? { id: access.membershipId } : q.membershipId ? { id: q.membershipId } : q.membershipIds ? { id: { in: q.membershipIds } } : {}) },
          select: { id: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
        }),
      ]);
      const people = members.filter((m) => {
        const wp = expandUnits(m.units, branches);
        if (q.branchId && !wp.branches.some((b) => b.id === q.branchId)) return false;
        return scope === 'OWN' || coversPerson(access, PERM, wp);
      });
      if (!people.length) return empty;
      const ids = people.map((p) => p.id);
      const from = yearReadFrom(year, today);
      const to = year === thisYear ? today : `${year}-12-31`;
      // Şubenin günü başlangıçta UTC'den bir gün sapabilir: bir gün pay bırakılır, gün sonra süzülür.
      const lo = new Date(Date.parse(`${from}T00:00:00Z`) - DAY);
      const hi = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY);
      const forgotten = new Date(now.getTime() - MISSING_CLOCK_OUT_HOURS * 3_600_000);

      const [days, extras, bases, marks, leaves] = await Promise.all([
        tx.$queryRaw<{ membership_id: string; branch_id: string; day: string; net: number; missing: number }[]>(Prisma.sql`
          SELECT r.membership_id, r.branch_id,
                 to_char((r.clock_in_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(NULLIF(b.timezone, ''), z.timezone), 'YYYY-MM-DD') AS day,
                 SUM(CASE WHEN r.clock_out_at IS NULL OR r.clock_out_missing THEN 0
                     ELSE GREATEST(0, EXTRACT(EPOCH FROM r.clock_out_at - r.clock_in_at) / 60 - COALESCE(k.minutes, 0)) END)::float8 AS net,
                 COUNT(*) FILTER (WHERE r.clock_out_missing OR (r.clock_out_at IS NULL AND r.clock_in_at <= (${forgotten.toISOString()}::timestamptz AT TIME ZONE 'UTC')))::int AS missing
            FROM attendance_records r
            JOIN branches b ON b.id = r.branch_id
            JOIN businesses z ON z.id = b.business_id
            LEFT JOIN LATERAL (
              SELECT SUM(GREATEST(0, EXTRACT(EPOCH FROM LEAST(COALESCE(m.ended_at, r.clock_out_at), r.clock_out_at) - GREATEST(m.started_at, r.clock_in_at)) / 60)) AS minutes
                FROM attendance_breaks m WHERE m.attendance_record_id = r.id AND NOT m.paid
            ) k ON true
           WHERE r.membership_id = ANY(${ids}::uuid[]) AND r.clock_in_at >= (${lo.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND r.clock_in_at < (${hi.toISOString()}::timestamptz AT TIME ZONE 'UTC')
           GROUP BY 1, 2, 3`),
        // Giriş çıkışa bağlı bildirim o kaydın süresinde zaten var; çıkışı eksik kayıtta ise tek kanıt odur.
        tx.$queryRaw<{ membership_id: string; branch_id: string; day: string; minutes: number }[]>(Prisma.sql`
          SELECT o.membership_id, o.branch_id, to_char(o.work_date, 'YYYY-MM-DD') AS day, SUM(o.approved_minutes)::int AS minutes
            FROM overtime_records o
            LEFT JOIN attendance_records r ON r.id = o.attendance_record_id
           WHERE o.membership_id = ANY(${ids}::uuid[]) AND o.status = 'APPROVED'
             AND o.work_date >= ${from}::date AND o.work_date <= ${to}::date
             AND (r.id IS NULL OR r.clock_out_missing OR r.clock_out_at IS NULL)
           GROUP BY 1, 2, 3`),
        loadPeopleBase(tx, ids),
        loadWeeklyOffMarks(tx, ids, from, to),
        tx.leaveRequest.findMany({
          where: { membershipId: { in: ids }, status: 'APPROVED', startMinute: null, startDate: { lte: new Date(`${to}T00:00:00Z`) }, endDate: { gte: new Date(`${from}T00:00:00Z`) } },
          select: { membershipId: true, startDate: true, endDate: true },
        }),
      ]);
      const holidays = await loadHolidays(tx, [...new Set([...bases.values()].flatMap((b) => b.businessIds))], from, to);

      type Acc = { clocked: Map<string, number>; extra: Map<string, number>; missing: number; branches: Set<string> };
      const acc = new Map<string, Acc>();
      const of = (id: string) => {
        let a = acc.get(id);
        if (!a) acc.set(id, (a = { clocked: new Map(), extra: new Map(), missing: 0, branches: new Set() }));
        return a;
      };
      const inYear = (d: string) => d.startsWith(`${year}-`) && d <= to;
      for (const r of days) {
        if (r.day < from || r.day > to) continue;
        const a = of(r.membership_id);
        a.clocked.set(r.day, (a.clocked.get(r.day) ?? 0) + r.net);
        if (!inYear(r.day)) continue;
        a.missing += r.missing;
        a.branches.add(r.branch_id);
      }
      for (const r of extras) {
        const a = of(r.membership_id);
        a.extra.set(r.day, (a.extra.get(r.day) ?? 0) + r.minutes);
        if (inYear(r.day)) a.branches.add(r.branch_id);
      }

      const leaveDays = new Map<string, Set<string>>();
      for (const l of leaves) {
        const set = leaveDays.get(l.membershipId) ?? new Set<string>();
        for (let t = Math.max(l.startDate.getTime(), Date.parse(`${from}T00:00:00Z`)); t <= Math.min(l.endDate.getTime(), Date.parse(`${to}T00:00:00Z`)); t += DAY) set.add(new Date(t).toISOString().slice(0, 10));
        leaveDays.set(l.membershipId, set);
      }
      const visible = new Map(branches.map((b) => [b.id, access.coversBranch(PERM, b)]));
      const rows = people.flatMap((p) => {
        const a = acc.get(p.id);
        const base = bases.get(p.id);
        if (!a || !base) return [];
        const off = new Map<string, string>();
        for (const b of base.businessIds) for (const [d, n] of holidays.get(b) ?? []) off.set(d, n);
        const y = yearOvertime({ year, today, clocked: a.clocked, extra: a.extra, restDay: base.restDay, weeklyOffMarks: marks.get(p.id), leave: leaveDays.get(p.id), holidays: off });
        if (y.level === 'OK') return [];
        return [
          {
            membershipId: p.id,
            personName: p.user.fullName,
            ...y,
            missingClockOuts: a.missing,
            /** Toplamda, bakan kişinin görmediği bir şubenin süresi de var. */
            otherPlaces: scope !== 'OWN' && [...a.branches].some((b) => visible.get(b) === false),
          },
        ];
      });
      rows.sort((a, b) => RANK[a.level] - RANK[b.level] || b.minutes - a.minutes || a.personName.localeCompare(b.personName, 'tr'));
      return { ...empty, people: people.length, rows };
    });
  }

  /** Karar bekleyen kişiler için uyarı metni: bu yılın sınırı doldu ya da dolmak üzere. Görme yetkisi yoksa boş döner. */
  async warnings(access: Access, membershipIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!membershipIds.length || !access.scopeOf(PERM)) return out;
    const { rows } = await this.year(access, { membershipIds: [...new Set(membershipIds)] });
    for (const r of rows) {
      if (r.level === 'OVER') out.set(r.membershipId, tr('Bu yılki fazla mesaisi {sure}; yıllık 270 saatlik yasal sınır aşıldı.', { sure: durationText(r.minutes) }));
      else if (r.level === 'NEAR') out.set(r.membershipId, tr('Bu yılki fazla mesaisi {sure}; yıllık 270 saatlik yasal sınıra {kalan} kaldı.', { sure: durationText(r.minutes), kalan: durationText(r.remainingMinutes) }));
    }
    return out;
  }
}
