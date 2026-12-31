/**
 * Haftalık ve aylık personel maliyeti raporu.
 *
 * Maliyet giriş-çıkış kayıtlarından, planlanan maliyet vardiyalardan
 * hesaplanır (bkz. cost.ts). Rapor şube ve kişi kırılımı verir ve şube
 * maliyetini o şubenin net cirosuna oranlar.
 *
 * Yetki:
 *  - Rapor PAYROLL_VIEW ister; şubeler bu iznin kapsamından gelir.
 *  - Şube toplamları o şubede çalışan herkesi içerir (genel bakışla aynı).
 *  - Kişi satırları yalnızca yetkilinin PAYROLL_VIEW ile kapsadığı kişiler
 *    içindir; diğerleri yalnızca sayı olarak (`hiddenPeople`) belirtilir.
 *  - Ciro ve oran yalnızca SALES_VIEW ile de görülen şubelerde verilir.
 * Her şube kendi saat dilimindeki günle hesaplanır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { currencyCode, MixedCurrencyException, moneyHead } from '../sales/currency';
import { PrismaService, Tx } from '../db/prisma.service';
import { Bucket, bucketKey, buckets, BucketSize, defaultRange } from '../reports/buckets';
import { CsvColumn, toCsv } from '../reports/csv';
import { dayStartIn, reportPeriod } from '../reports/period';
import type { CsvResult } from '../reports/reports.service';
import { dayIn, parseDay } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { BranchDayWindow, costRatio, laborByPersonDay, RateBook } from './cost';
import { laborWhy, type LaborWhy } from './labor-why';
import { BREAK_SELECT } from '../workforce/breaks';

const VIEW = 'PAYROLL_VIEW';
const DAY = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';

export interface LaborReportQuery {
  from?: string;
  to?: string;
  businessId?: string;
  branchId?: string;
  membershipId?: string;
  groupBy?: BucketSize;
}

interface RBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  currency: string;
}

/** Kesirli toplam; çıktıda yuvarlanır. */
interface Acc {
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
}

export interface LaborCell {
  cost: number;
  minutes: number;
  plannedCost: number;
  plannedMinutes: number;
  /** Net ciro (kuruş); ciroyu görme yetkisi yoksa null. */
  net: number | null;
  /** Maliyet / net ciro (%). */
  ratio: number | null;
}

/** "Neden değişti?" kıyasının bir yanı. */
export type LaborWhySide = LaborCell & Pick<Bucket, 'from' | 'to' | 'label'>;

const zero = (): Acc => ({ cost: 0, minutes: 0, plannedCost: 0, plannedMinutes: 0 });
const add = (a: Acc, b: Acc) => {
  a.cost += b.cost;
  a.minutes += b.minutes;
  a.plannedCost += b.plannedCost;
  a.plannedMinutes += b.plannedMinutes;
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

function cell(a: Acc, net: number | null): LaborCell {
  const cost = Math.round(a.cost);
  return {
    cost,
    minutes: a.minutes,
    plannedCost: Math.round(a.plannedCost),
    plannedMinutes: a.plannedMinutes,
    net,
    ratio: net === null ? null : costRatio(cost, net),
  };
}

/** Aralık kenarındaki dönem kırpılır; kıyasa yalnız bütün günleri raporda olan ve bitmiş dönem girer. */
function fullPeriods(periods: Bucket[], size: BucketSize, today: string): Bucket[] {
  return periods.filter((p) => {
    if (p.to >= today) return false;
    if (size === 'week') return p.from === p.key && Date.parse(p.to) - Date.parse(p.from) === 6 * DAY;
    const next = new Date(Date.parse(p.to) + DAY);
    return size === 'month' && p.from.endsWith('-01') && next.getUTCDate() === 1;
  });
}

@Injectable()
export class LaborReportService {
  constructor(private readonly db: PrismaService) {}

  private async branches(tx: Tx, access: Access, q: LaborReportQuery): Promise<RBranch[]> {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Personel maliyetini görme yetkiniz yok.');
    if (q.businessId) {
      const b = await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } });
      if (!b) throw new NotFoundException('İşletme bulunamadı.');
    }
    if (q.branchId) {
      const b = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
      if (!b) throw new NotFoundException('Şube bulunamadı.');
    }
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true, currency: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let list: RBranch[] = rows.map((b) => ({
      id: b.id,
      name: b.name,
      businessId: b.businessId,
      businessName: b.business.name,
      timezone: b.timezone ?? b.business.timezone,
      currency: currencyCode(b.business.currency),
    }));
    if (q.businessId) {
      list = list.filter((b) => b.businessId === q.businessId);
      if (!list.length && !access.coversBusiness(VIEW, q.businessId)) throw new ForbiddenException('Bu işletmeyi göremezsiniz.');
    }
    if (q.branchId) {
      list = list.filter((b) => b.id === q.branchId);
      if (!list.length) throw new ForbiddenException('Bu şubeyi göremezsiniz.');
    }
    return list;
  }

  /** `allBusinesses`: çağıran yalnız şube satırlarını kullanır, işletmelerin birimi farklı olabilir. */
  async report(access: Access, q: LaborReportQuery, now = new Date(), opts: { allBusinesses?: boolean } = {}) {
    if (!access.has(VIEW)) throw new ForbiddenException('Personel maliyetini görme yetkiniz yok.');
    const size: BucketSize = q.groupBy ?? 'week';
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access, q);
      const allBranches = await activeBranches(tx);
      // Ücretler işletmenin birimindedir: birimler farklıysa ortak maliyet yoktur.
      const units = [...new Set(branches.map((b) => b.currency))].sort();
      if (units.length > 1 && !opts.allBusinesses) throw new MixedCurrencyException(units);

      if (q.membershipId) {
        const m = await tx.membership.findUnique({ where: { id: q.membershipId }, include: { units: { select: { businessId: true, branchId: true } } } });
        if (!m) throw new NotFoundException('Kişi bulunamadı.');
        if (!coversPerson(access, VIEW, expandUnits(m.units, allBranches))) throw new ForbiddenException('Bu kişinin maliyetini göremezsiniz.');
      }

      const timeZone = branches[0]?.timezone ?? allBranches[0]?.timezone ?? DEFAULT_TZ;
      const today = parseDay(dayIn(now, timeZone))!;
      const def = defaultRange(today, size);
      const period = reportPeriod(q.from ?? (q.to ? undefined : def.from), q.to ?? def.to, timeZone, now);
      const periods = buckets(period.firstDay, period.lastDay, size);

      // Her şubenin her günü, kendi saat diliminde.
      const windows: BranchDayWindow[] = [];
      for (const b of branches) {
        for (let t = period.firstDay.getTime(); t <= period.lastDay.getTime(); t += DAY) {
          const d = new Date(t);
          windows.push({ branchId: b.id, key: iso(d), day: d, start: dayStartIn(d, b.timezone), end: dayStartIn(new Date(t + DAY), b.timezone) });
        }
      }
      const ids = branches.map((b) => b.id);
      let lo = Infinity;
      let hi = -Infinity;
      for (const w of windows) {
        lo = Math.min(lo, w.start.getTime());
        hi = Math.max(hi, w.end.getTime());
      }
      const person = q.membershipId ? { membershipId: q.membershipId } : {};
      const [records, shifts] = ids.length
        ? await Promise.all([
            tx.attendanceRecord.findMany({
              where: { branchId: { in: ids }, ...person, clockInAt: { lt: new Date(hi) }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: new Date(lo) } }] },
              select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, breaks: BREAK_SELECT },
            }),
            tx.shift.findMany({
              where: { branchId: { in: ids }, ...person, startsAt: { lt: new Date(hi) }, endsAt: { gt: new Date(lo) } },
              select: { membershipId: true, branchId: true, startsAt: true, endsAt: true },
            }),
          ])
        : [[], []];
      const peopleIds = [...new Set([...records.map((r) => r.membershipId), ...shifts.map((s) => s.membershipId)])];
      const rates = peopleIds.length
        ? await tx.memberPayRate.findMany({
            where: { membershipId: { in: peopleIds } },
            select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true },
          })
        : [];
      const book = new RateBook(rates);
      const labor = laborByPersonDay(windows, records, shifts, book, now);

      // Ciro: yalnızca SALES_VIEW ile de görülen şubeler.
      const salesBranches = branches.filter((b) => access.coversBranch('SALES_VIEW', b));
      const others = new Set<string>();
      const otherAt = new Set<string>(); // `${branchId}|${bucket}`
      const net = new Map<string, number>(); // `${branchId}|${day}`
      if (salesBranches.length && ids.length) {
        const rows = await tx.$queryRaw<{ branch_id: string; day: string; currency: string; net: number }[]>(Prisma.sql`
          SELECT s.branch_id::text AS branch_id, to_char(s.business_date, 'YYYY-MM-DD') AS day, upper(trim(s.currency)) AS currency,
            COALESCE(SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total)), 0)::float8 AS net
          FROM sales s
          WHERE s.status = 'COMPLETED' AND s.branch_id = ANY(${salesBranches.map((b) => b.id)}::uuid[])
            AND s.business_date BETWEEN ${period.fromDay}::date AND ${period.toDay}::date
          GROUP BY 1, 2, 3`);
        const unitOf = new Map(branches.map((b) => [b.id, b.currency]));
        // Maliyet işletmenin birimindedir; başka birimin cirosu eklenmez, o dönemin oranı verilmez.
        for (const r of rows) {
          if (r.currency === unitOf.get(r.branch_id)) net.set(`${r.branch_id}|${r.day}`, Number(r.net));
          else {
            others.add(r.currency);
            otherAt.add(`${r.branch_id}|${bucketKey(r.day, size)}`);
          }
        }
      }
      const hasSales = new Set(salesBranches.map((b) => b.id));
      const inRange = (day: string) => day >= period.fromDay && day <= period.toDay;

      // Şube × dönem toplamları.
      const branchAcc = new Map<string, Acc>(); // `${branchId}|${bucket}`
      const personAcc = new Map<string, Acc>(); // `${membershipId}|${bucket}`
      for (const r of labor.rows) {
        if (!inRange(r.day)) continue;
        const k = bucketKey(r.day, size);
        const ba = branchAcc.get(`${r.branchId}|${k}`) ?? zero();
        add(ba, r);
        branchAcc.set(`${r.branchId}|${k}`, ba);
        const pa = personAcc.get(`${r.membershipId}|${k}`) ?? zero();
        add(pa, r);
        personAcc.set(`${r.membershipId}|${k}`, pa);
      }
      // Ücreti sonradan girilen kişinin önceki günleri maliyetsizdir ("Neden değişti?" bunu zam saymaz).
      const unpaid = new Map<string, number>(); // `${membershipId}|${bucket}`
      for (const r of labor.rows) {
        if (!inRange(r.day) || !r.minutes || book.on(r.membershipId, new Date(`${r.day}T00:00:00.000Z`))) continue;
        const k = `${r.membershipId}|${bucketKey(r.day, size)}`;
        unpaid.set(k, (unpaid.get(k) ?? 0) + r.minutes);
      }
      const branchNet = new Map<string, number>();
      for (const [k, v] of net) {
        const [branchId, day] = k.split('|');
        if (!inRange(day)) continue;
        const bk = `${branchId}|${bucketKey(day, size)}`;
        branchNet.set(bk, (branchNet.get(bk) ?? 0) + v);
      }
      const netOf = (branchId: string, bucket: string) => (hasSales.has(branchId) ? (branchNet.get(`${branchId}|${bucket}`) ?? 0) : null);

      /** Oran yalnızca ciro görülen şubelerden: maliyeti ve ciroyu ayrı topla. */
      const sum = (branchIds: string[], bucketKeys: string[]): LaborCell => {
        const a = zero();
        const ratioPart = zero();
        let n = 0;
        for (const id of branchIds) {
          for (const bk of bucketKeys) {
            const x = branchAcc.get(`${id}|${bk}`);
            if (x) add(a, x);
            if (hasSales.has(id)) {
              if (x) add(ratioPart, x);
              n += netOf(id, bk) ?? 0;
            }
          }
        }
        const seen = branchIds.some((id) => hasSales.has(id));
        const out = cell(a, seen ? n : null);
        const partial = branchIds.some((id) => bucketKeys.some((bk) => otherAt.has(`${id}|${bk}`)));
        out.ratio = seen && !partial ? costRatio(Math.round(ratioPart.cost), n) : null;
        return out;
      };
      const keys = periods.map((p) => p.key);

      const periodRows = periods.map((p: Bucket) => ({
        ...p,
        total: sum(ids, [p.key]),
        branches: branches.map((b) => ({ id: b.id, ...sum([b.id], [p.key]) })),
      }));

      // Kişiler: yalnızca kapsanan kişiler.
      const members = peopleIds.length
        ? await tx.membership.findMany({
            where: { id: { in: peopleIds } },
            include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
          })
        : [];
      const visible = members.filter((m) => coversPerson(access, VIEW, expandUnits(m.units, allBranches)));
      const branchesOf = new Map<string, Set<string>>();
      for (const r of labor.rows) {
        if (!inRange(r.day)) continue;
        const s = branchesOf.get(r.membershipId) ?? new Set<string>();
        s.add(r.branchId);
        branchesOf.set(r.membershipId, s);
      }
      const people = visible
        .map((m) => {
          const total = zero();
          const per = keys.map((k) => {
            const a = personAcc.get(`${m.id}|${k}`) ?? zero();
            add(total, a);
            return { key: k, ...cell(a, null) };
          });
          const t = cell(total, null);
          return {
            membershipId: m.id,
            personName: m.user.fullName,
            branchIds: [...(branchesOf.get(m.id) ?? [])],
            cost: t.cost,
            minutes: t.minutes,
            plannedCost: t.plannedCost,
            plannedMinutes: t.plannedMinutes,
            /** Ücreti girilmemiş günlerde çalıştığı dakika. */
            unpaidMinutes: keys.reduce((a, k) => a + (unpaid.get(`${m.id}|${k}`) ?? 0), 0),
            periods: per,
          };
        })
        .filter((p) => p.minutes > 0 || p.plannedMinutes > 0)
        .sort((a, b) => b.cost - a.cost || a.personName.localeCompare(b.personName, 'tr'));

      const visibleIds = new Set(visible.map((m) => m.id));
      const missing = labor.missingRate.filter((id) => visibleIds.has(id));
      const activePeople = new Set(labor.rows.filter((r) => inRange(r.day)).map((r) => r.membershipId));

      // "Neden değişti?": son iki tam dönem. Arada kayıt olmayan dönem varsa da takvimde art ardadır.
      const [before, after] = fullPeriods(periods, size, iso(today)).slice(-2);
      let why: (LaborWhy & { before: LaborWhySide; after: LaborWhySide }) | null = null;
      if (after) {
        const side = (b: Bucket) => ({ from: b.from, to: b.to, label: b.label, ...periodRows.find((p) => p.key === b.key)!.total });
        const [from, to] = [side(before), side(after)];
        const at = (p: (typeof people)[number], key: string) => {
          const c = p.periods.find((x) => x.key === key)!;
          return { cost: c.cost, minutes: c.minutes };
        };
        const gap = (id: string, key: string) => unpaid.get(`${id}|${key}`) ?? 0;
        if (from.minutes || to.minutes) {
          why = { ...laborWhy({ before: from, after: to, people: people.map((p) => ({ membershipId: p.membershipId, personName: p.personName, before: at(p, before.key), after: at(p, after.key), unpaid: { before: gap(p.membershipId, before.key), after: gap(p.membershipId, after.key) } })) }), before: from, after: to };
        }
      }

      return {
        currency: units.length === 1 ? units[0] : null,
        /** Ciroya katılmayan satışların birimleri. */
        otherCurrencies: [...others].sort(),
        from: period.fromDay,
        to: period.toDay,
        groupBy: size,
        timeZone,
        asOf: now.toISOString(),
        salesVisible: hasSales.size > 0,
        branches: branches.map((b) => ({
          id: b.id,
          name: b.name,
          businessId: b.businessId,
          businessName: b.businessName,
          salesVisible: hasSales.has(b.id),
          ...sum([b.id], keys),
        })),
        total: sum(ids, keys),
        periods: periodRows,
        why,
        people,
        hiddenPeople: [...activePeople].filter((id) => !visibleIds.has(id)).length,
        missingRates: members
          .filter((m) => missing.includes(m.id))
          .map((m) => ({ membershipId: m.id, personName: m.user.fullName }))
          .sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
      };
    });
  }

  /** Verilen iki dönemin farkı; asistanın "personel maliyeti neden arttı" yanıtı (labor-why.ts). */
  async compare(access: Access, q: Pick<LaborReportQuery, 'businessId' | 'branchId'>, before: { from: string; to: string }, after: { from: string; to: string }, now = new Date()) {
    const read = (r: { from: string; to: string }) => this.report(access, { ...q, from: r.from, to: r.to, groupBy: 'month' }, now);
    const [old, current] = [await read(before), await read(after)];
    const none = { cost: 0, minutes: 0, unpaidMinutes: 0 };
    const side = (r: typeof old, id: string) => r.people.find((p) => p.membershipId === id) ?? none;
    const names = new Map([...old.people, ...current.people].map((p) => [p.membershipId, p.personName]));
    const pick = ({ cost, minutes }: { cost: number; minutes: number }) => ({ cost, minutes });
    const people = [...names].map(([membershipId, personName]) => ({ membershipId, personName, before: pick(side(old, membershipId)), after: pick(side(current, membershipId)), unpaid: { before: side(old, membershipId).unpaidMinutes, after: side(current, membershipId).unpaidMinutes } }));
    const missing = new Set([...old.missingRates, ...current.missingRates].map((m) => m.membershipId)).size;
    return { ...laborWhy({ before: old.total, after: current.total, people }), before: old.total, after: current.total, missing };
  }

  csv(r: Awaited<ReturnType<LaborReportService['report']>>, by: 'branch' | 'person', lang: Lang = 'tr'): CsvResult {
    const tl = (k: number | null) => (k === null ? null : Math.round(k) / 100);
    const hours = (m: number) => Math.round((m / 60) * 100) / 100;
    const name = new Map(r.branches.map((b) => [b.id, b]));
    if (by === 'person') {
      type Row = { period: (typeof r.periods)[number]; person: (typeof r.people)[number]; c: (typeof r.people)[number]['periods'][number] };
      const rows: Row[] = [];
      for (const p of r.periods) {
        for (const person of r.people) {
          const c = person.periods.find((x) => x.key === p.key)!;
          if (c.minutes || c.plannedMinutes) rows.push({ period: p, person, c });
        }
      }
      const cols: CsvColumn<Row>[] = [
        { header: t(lang, 'Dönem'), value: (x) => x.period.label },
        { header: t(lang, 'Başlangıç'), value: (x) => x.period.from },
        { header: t(lang, 'Bitiş'), value: (x) => x.period.to },
        { header: t(lang, 'Kişi'), value: (x) => x.person.personName },
        { header: t(lang, 'Şubeler'), value: (x) => x.person.branchIds.map((id) => name.get(id)?.name ?? '').filter(Boolean).join(', ') },
        { header: t(lang, 'Çalışılan saat'), value: (x) => hours(x.c.minutes) },
        { header: moneyHead(t(lang, 'Personel maliyeti (TL)'), r.currency), value: (x) => tl(x.c.cost) },
        { header: t(lang, 'Planlanan saat'), value: (x) => hours(x.c.plannedMinutes) },
        { header: moneyHead(t(lang, 'Planlanan maliyet (TL)'), r.currency), value: (x) => tl(x.c.plannedCost) },
      ];
      return { filename: `personel-maliyeti-kisi_${r.from}_${r.to}.csv`, csv: toCsv(cols, rows) };
    }
    type Row = { period: (typeof r.periods)[number]; businessName: string; branchName: string; c: LaborCell };
    const rows: Row[] = [];
    for (const p of r.periods) {
      for (const b of p.branches) {
        const info = name.get(b.id)!;
        rows.push({ period: p, businessName: info.businessName, branchName: info.name, c: b });
      }
      rows.push({ period: p, businessName: '', branchName: t(lang, 'Toplam'), c: p.total });
    }
    const cols: CsvColumn<Row>[] = [
      { header: t(lang, 'Dönem'), value: (x) => x.period.label },
      { header: t(lang, 'Başlangıç'), value: (x) => x.period.from },
      { header: t(lang, 'Bitiş'), value: (x) => x.period.to },
      { header: t(lang, 'İşletme'), value: (x) => x.businessName },
      { header: t(lang, 'Şube'), value: (x) => x.branchName },
      { header: t(lang, 'Çalışılan saat'), value: (x) => hours(x.c.minutes) },
      { header: moneyHead(t(lang, 'Personel maliyeti (TL)'), r.currency), value: (x) => tl(x.c.cost) },
      { header: t(lang, 'Planlanan saat'), value: (x) => hours(x.c.plannedMinutes) },
      { header: moneyHead(t(lang, 'Planlanan maliyet (TL)'), r.currency), value: (x) => tl(x.c.plannedCost) },
      { header: moneyHead(t(lang, 'Net ciro (TL)'), r.currency), value: (x) => tl(x.c.net) },
      { header: t(lang, 'Maliyet / ciro (%)'), value: (x) => x.c.ratio },
    ];
    return { filename: `personel-maliyeti_${r.from}_${r.to}.csv`, csv: toCsv(cols, rows) };
  }
}
