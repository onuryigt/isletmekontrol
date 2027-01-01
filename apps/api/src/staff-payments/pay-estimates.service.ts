/**
 * Tahmini maaş (46. aşama). Puantajdan (30. aşama), tarihli ücretlerden
 * (8. aşama) ve onaylı fazla mesaiden (41. aşama) kişi bazında dönem
 * tahmini çıkarır; personel ödemeleri defterindeki dönem hak edişi, ödemesi
 * ve kalan bakiyeyle yan yana koyar. **Resmi bordro değildir.**
 *
 * Yetki: görmek PAYROLL_VIEW, tahmini hak ediş olarak eklemek
 * PAYROLL_MANAGE. Puantaj işletme bazındadır (fazla mesai ayarı işletmenin),
 * bu yüzden tahmin de bir işletme için çıkar.
 */
import { t, type Lang } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { RateBook } from '../payroll/cost';
import { CsvColumn, toCsv } from '../reports/csv';
import { daysBetween } from '../timesheet/timesheet';
import { TimesheetService } from '../timesheet/timesheet.service';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { parseDay } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { advanceBasis, monthStart, previousMonthEnd } from './advance-basis';
import { accrualParts, ConditionsFor, defaultConditions, EstimateResult, estimatePerson, OVERTIME_MODE_LABEL, OvertimeMode } from './pay-estimate';
import { MAX_STAFF_AMOUNT } from './staff-payments';
import { AccruePayEstimateDto, AdvanceBasisQueryDto, PayEstimateQueryDto } from './staff-payments.dto';
import { ledgerFigures, PAYROLL_MANAGE, PAYROLL_VIEW, StaffExportFile } from './staff-payments.service';
import { labelText } from '../i18n/label-text';

const dbDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
const tl = (kurus: number) => Math.round(kurus) / 100;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const estimateKey = (membershipId: string, from: string, to: string, part: 'salary' | 'overtime') => `estimate:${membershipId}:${from}:${to}:${part}`;

export interface EstimateLedger {
  /** Dönem içindeki hak edişler ve ödemeler (kuruş). */
  accruedInPeriod: number;
  paidInPeriod: number;
  advancesInPeriod: number;
  /** Dönem sonuna kadarki bütün kayıtlarla kalan (kuruş). */
  balance: number;
  /** Bu dönemin tahmini hak ediş olarak eklendi mi? */
  estimateAccrued: boolean;
}

@Injectable()
export class PayEstimatesService {
  constructor(
    private readonly db: PrismaService,
    private readonly timesheets: TimesheetService,
  ) {}

  /**
   * Çalışma koşullarının giriş noktası. Bugün işletmenin puantaj ayarından
   * gelir; kişiye özel çalışma koşulları ve izin türlerinin ücretli/ücretsiz
   * ayarı (40. aşama) eklendiğinde yalnızca burası değişir.
   */
  conditionsFor(_tx: Tx, settings: Parameters<typeof defaultConditions>[0], _membershipIds: string[]): Promise<ConditionsFor> {
    return Promise.resolve(defaultConditions(settings));
  }

  async estimate(access: Access, q: PayEstimateQueryDto & { membershipId?: string }, now = new Date()) {
    if (!access.has(PAYROLL_VIEW)) throw new ForbiddenException('Tahmini maaşı görme yetkiniz yok.');
    const mode: OvertimeMode = q.overtimeMode ?? 'APPROVED';
    const ts = await this.timesheets.timesheet(
      access,
      { month: q.month, from: q.from, to: q.to, businessId: q.businessId, branchId: q.branchId, membershipId: q.membershipId },
      now,
      PAYROLL_VIEW,
    );
    return this.db.run(access, async (tx) => {
      const ids = ts.rows.map((r) => r.membershipId);
      const [members, rates, period, upTo, accrued] = await Promise.all([
        tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, hiredOn: true, leftOn: true, status: true } }),
        tx.memberPayRate.findMany({ where: { membershipId: { in: ids }, effectiveFrom: { lte: dbDay(ts.to) } } }),
        tx.staffLedgerEntry.groupBy({
          by: ['membershipId', 'kind', 'category'],
          where: { membershipId: { in: ids }, deletedAt: null, entryDate: { gte: dbDay(ts.from), lte: dbDay(ts.to) } },
          _sum: { amount: true },
        }),
        ledgerFigures(tx, ids, { to: ts.to }),
        tx.staffLedgerEntry.findMany({
          where: { membershipId: { in: ids }, deletedAt: null, sourceKey: { in: ids.map((id) => estimateKey(id, ts.from, ts.to, 'salary')) } },
          select: { membershipId: true },
        }),
      ]);
      const memberOf = new Map(members.map((m) => [m.id, m]));
      const book = new RateBook(rates);
      const conditions = await this.conditionsFor(tx, ts.settings, ids);
      const accruedSet = new Set(accrued.map((a) => a.membershipId));
      const ledger = new Map<string, EstimateLedger>();
      for (const id of ids) ledger.set(id, { accruedInPeriod: 0, paidInPeriod: 0, advancesInPeriod: 0, balance: upTo.get(id)?.balance ?? 0, estimateAccrued: accruedSet.has(id) });
      for (const g of period) {
        const l = ledger.get(g.membershipId)!;
        const amount = g._sum.amount ?? 0;
        if (g.kind === 'ACCRUAL') l.accruedInPeriod += amount;
        else {
          l.paidInPeriod += amount;
          if (g.category === 'ADVANCE') l.advancesInPeriod += amount;
        }
      }

      const rows = ts.rows.map((r) => {
        const m = memberOf.get(r.membershipId);
        const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
        const result: EstimateResult = estimatePerson(
          {
            membershipId: r.membershipId,
            hiredOn: iso(m?.hiredOn),
            leftOn: iso(m?.leftOn),
            days: r.cells.map((c) => ({
              ...c,
              plannedMinutes: r.plannedDays[c.day] ?? 0,
              approvedOvertimeMinutes: r.overtimeDays[c.day]?.approved ?? 0,
              pendingOvertimeMinutes: r.overtimeDays[c.day]?.pending ?? 0,
            })),
          },
          book,
          conditions,
          ts.settings,
          mode,
        );
        const warnings: string[] = [];
        // PDF Türkçe belgedir; ekran dili karışmaz.
        const lang = q.format === 'pdf' ? 'tr' : currentLanguage();
        if (!result.rate) warnings.push(t(lang, 'Ücret kaydı yok'));
        else if (result.totals.unpricedDays > 0) warnings.push(t(lang, '{n} gün için ücret kaydı yok', { n: result.totals.unpricedDays }));
        if (result.rateChanged) warnings.push(t(lang, 'Dönem içinde ücret değişti'));
        if (result.totals.openDays > 0) warnings.push(t(lang, '{n} gün çıkışı yapılmamış kayıt', { n: result.totals.openDays }));
        if (mode === 'APPROVED' && result.totals.pendingOvertimeMinutes > 0) warnings.push(t(lang, 'Onay bekleyen fazla mesai var'));
        return {
          membershipId: r.membershipId,
          personName: r.personName,
          hiredOn: iso(m?.hiredOn),
          leftOn: iso(m?.leftOn),
          rate: result.rate,
          rateChanged: result.rateChanged,
          totals: result.totals,
          days: result.days,
          ledger: ledger.get(r.membershipId)!,
          warnings,
        };
      });
      const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((s, x) => s + f(x), 0);
      const cond = conditions(ids[0] ?? '', ts.from);
      return {
        business: ts.business,
        businesses: ts.businesses,
        branches: ts.branches,
        from: ts.from,
        to: ts.to,
        timeZone: ts.timeZone,
        settings: ts.settings,
        overtimeMode: mode,
        overtimeModeLabel: labelText(OVERTIME_MODE_LABEL[mode]),
        conditions: { dailyMinutes: cond.dailyMinutes, paidLeaveTypes: [...cond.paidLeaveTypes], paidRestDay: cond.paidRestDay, paidHoliday: cond.paidHoliday },
        rows,
        totals: {
          people: rows.length,
          priced: rows.filter((x) => x.rate).length,
          base: sum((x) => x.totals.base),
          deductions: sum((x) => x.totals.absenceDeduction + x.totals.unpaidLeaveDeduction),
          overtimePay: sum((x) => x.totals.overtimePay),
          extraPay: sum((x) => x.totals.restDayWorkPay + x.totals.holidayWorkPay + x.totals.paidLeavePay + x.totals.paidHolidayPay),
          total: sum((x) => x.totals.total),
          accruedInPeriod: sum((x) => x.ledger.accruedInPeriod),
          paidInPeriod: sum((x) => x.ledger.paidInPeriod),
          balance: sum((x) => x.ledger.balance),
        },
        canManage: access.has(PAYROLL_MANAGE),
      };
    });
  }

  /** Özet: gün dökümü olmadan. */
  async summary(access: Access, q: PayEstimateQueryDto, now = new Date()) {
    const r = await this.estimate(access, q, now);
    return { ...r, rows: r.rows.map(({ days: _days, ...rest }) => rest) };
  }

  /** Bir kişinin gün gün dökümü ve dönem kayıtları. */
  async person(access: Access, membershipId: string, q: PayEstimateQueryDto, now = new Date()) {
    const r = await this.estimate(access, { ...q, membershipId }, now);
    const row = r.rows[0];
    const entries = await this.db.run(access, (tx) =>
      tx.staffLedgerEntry.findMany({
        where: { membershipId, deletedAt: null, entryDate: { gte: dbDay(r.from), lte: dbDay(r.to) } },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, kind: true, category: true, amount: true, entryDate: true, method: true, description: true, source: true },
      }),
    );
    const { rows: _rows, totals: _totals, ...meta } = r;
    return {
      ...meta,
      person: row,
      entries: entries.map((e) => ({ ...e, entryDate: e.entryDate.toISOString().slice(0, 10) })),
    };
  }

  /**
   * Avans dayanağı: kişinin çalıştığı işletmede bu ay (maaşı yazılmadıysa geçen
   * ay da) tahmini hak ettiği ile aldığı. Yetkilinin göremediği şubedeki ya da
   * öteki işletmedeki çalışma sayılamaz; o zaman `partial` döner.
   */
  async advance(access: Access, membershipId: string, q: AdvanceBasisQueryDto, now = new Date()) {
    if (!access.has(PAYROLL_VIEW)) throw new ForbiddenException('Tahmini maaşı görme yetkiniz yok.');
    if (q.day && !parseDay(q.day)) throw new BadRequestException('Tarih geçersiz.');
    const where = await this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { leftOn: true, hiredOn: true, units: { select: { businessId: true, branchId: true } } } });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const wp = expandUnits(m.units, await activeBranches(tx));
      if (!coversPerson(access, PAYROLL_VIEW, wp)) throw new ForbiddenException('Bu kişinin ödemelerini görme yetkiniz yok.');
      const seen = wp.branches.filter((b) => access.coversBranch(PAYROLL_VIEW, b));
      const main = seen[0]?.businessId;
      const business = main ? await tx.business.findUnique({ where: { id: main }, select: { timezone: true } }) : null;
      return { leftOn: m.leftOn, hiredOn: m.hiredOn, businessId: main, timeZone: business?.timezone ?? 'Europe/Istanbul', partial: seen.length < wp.branches.length || seen.some((b) => b.businessId !== main) };
    });
    const today = localClock(now, where.timeZone).day;
    const day = q.day && q.day < today ? q.day : today;
    const end = previousMonthEnd(day);
    const read = (from: string, to: string) => this.estimate(access, { from, to, businessId: where.businessId, membershipId }, now);
    const [current, previous] = [await read(monthStart(day), day), await read(monthStart(end), end)];
    const row = current.rows[0];
    const before = previous.rows[0];
    const payments = await this.db.run(access, async (tx) => {
      // Eski bir kayıt düzeltilirken ondan sonra yazılan ödemeler o günkü kalanı değiştirmez.
      const edited = q.exceptId ? await tx.staffLedgerEntry.findFirst({ where: { id: q.exceptId, membershipId }, select: { id: true, createdAt: true } }) : null;
      const earlier = edited ? { id: { not: edited.id }, OR: [{ entryDate: { lt: dbDay(day) } }, { entryDate: dbDay(day), createdAt: { lt: edited.createdAt } }] } : {};
      return tx.staffLedgerEntry.findMany({
        where: { membershipId, kind: 'PAYMENT', deletedAt: null, entryDate: { gte: dbDay(monthStart(end)) }, ...earlier },
        select: { category: true, amount: true, entryDate: true, periodEnd: true },
      });
    });
    const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
    const basis = advanceBasis(
      day,
      {
        current: row?.totals.total ?? 0,
        // İşe bu ay başladıysa geçen ayın maaşı olamaz. Ücret kaydının bu ay başlaması bunu göstermez.
        previous: where.hiredOn && iso(where.hiredOn)! >= monthStart(day) ? 0 : before?.rate ? before.totals.total : null,
        previousPartial: (before?.totals.unpricedDays ?? 0) > 0,
      },
      payments.map((p) => ({ category: p.category, amount: p.amount, day: iso(p.entryDate)!, periodEnd: iso(p.periodEnd) })),
    );
    return {
      day,
      priced: !!(row?.rate || before?.rate),
      /** Kişi bu ay başlamadan ayrılmışsa ayrıldığı gün. */
      leftOn: where.leftOn && iso(where.leftOn)! < monthStart(day) ? iso(where.leftOn) : null,
      /** Çalıştığı hâlde ücret kaydı olmadığı için sayılmayan günler. */
      unpricedDays: (row?.totals.unpricedDays ?? 0) + (basis.previous ? (before?.totals.unpricedDays ?? 0) : 0),
      partial: where.partial,
      ...basis,
    };
  }

  exportFile(r: Awaited<ReturnType<PayEstimatesService['summary']>>, format: 'csv' | 'xlsx', lang: Lang = 'tr'): StaffExportFile {
    type Row = (typeof r.rows)[number];
    const cols: CsvColumn<Row>[] = [
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      { header: t(lang, 'Ücret türü'), value: (x) => (x.rate ? (x.rate.payType === 'MONTHLY' ? t(lang, 'Aylık') : t(lang, 'Saatlik')) : t(lang, 'Ücret yok')) },
      { header: t(lang, 'Ücret (TL)'), value: (x) => (x.rate ? tl(x.rate.amount) : '') },
      { header: t(lang, 'Çalışılan gün'), value: (x) => x.totals.workedDays },
      { header: t(lang, 'Net çalışma (saat)'), value: (x) => Math.round((x.totals.netMinutes / 60) * 100) / 100 },
      { header: t(lang, 'Fazla mesai (saat)'), value: (x) => Math.round((x.totals.overtimeMinutes / 60) * 100) / 100 },
      { header: t(lang, 'Devamsız (gün)'), value: (x) => x.totals.absentDays },
      { header: t(lang, 'Ücretsiz izin (gün)'), value: (x) => x.totals.unpaidLeaveDays },
      { header: t(lang, 'Ücretli izin (gün)'), value: (x) => x.totals.paidLeaveDays },
      { header: t(lang, 'Taban (TL)'), value: (x) => tl(x.totals.base) },
      { header: t(lang, 'Devamsızlık kesintisi (TL)'), value: (x) => tl(x.totals.absenceDeduction) },
      { header: t(lang, 'Ücretsiz izin kesintisi (TL)'), value: (x) => tl(x.totals.unpaidLeaveDeduction) },
      { header: t(lang, 'Fazla mesai (TL)'), value: (x) => tl(x.totals.overtimePay) },
      { header: t(lang, 'Tatilde çalışma (TL)'), value: (x) => tl(x.totals.restDayWorkPay + x.totals.holidayWorkPay) },
      { header: t(lang, 'Ücretli izin ve tatil (TL)'), value: (x) => tl(x.totals.paidLeavePay + x.totals.paidHolidayPay) },
      { header: t(lang, 'Tahmini toplam (TL)'), value: (x) => tl(x.totals.total) },
      { header: t(lang, 'Dönemde hak ediş (TL)'), value: (x) => tl(x.ledger.accruedInPeriod) },
      { header: t(lang, 'Dönemde ödeme (TL)'), value: (x) => tl(x.ledger.paidInPeriod) },
      { header: t(lang, 'Dönemde avans (TL)'), value: (x) => tl(x.ledger.advancesInPeriod) },
      { header: t(lang, 'Kalan bakiye (TL)'), value: (x) => tl(x.ledger.balance) },
      { header: t(lang, 'Uyarılar'), value: (x) => x.warnings.join('; ') },
    ];
    const base = `tahmini-maas_${r.from}_${r.to}`;
    const meta = { from: r.from, to: r.to, businessId: r.business.id, overtimeMode: r.overtimeMode, rows: r.rows.length, format };
    if (format === 'xlsx') {
      const info: XlsxCell[][] = [
        [t(lang, 'Tahmini maaş'), t(lang, 'Tahmindir, resmi bordro değildir. Vergi, SGK ve yasal kesintiler hesaplanmaz.')],
        [t(lang, 'İşletme'), r.business.name],
        [t(lang, 'Dönem'), `${r.from} – ${r.to}`],
        [t(lang, 'Fazla mesai'), t(lang, r.overtimeModeLabel)],
      ];
      return {
        filename: `${base}.xlsx`,
        mime: XLSX_MIME,
        body: buildXlsx([
          { name: t(lang, 'Tahmini maaş'), rows: [cols.map((c) => c.header), ...r.rows.map((x) => cols.map((c) => c.value(x) as XlsxCell))], freezeFirstColumn: true, widths: [24, ...cols.slice(1).map(() => 15)] },
          { name: t(lang, 'Bilgi'), rows: info, widths: [16, 80] },
        ]),
        meta,
      };
    }
    return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(cols, r.rows), meta };
  }

  // ---------------------------------------------------------------------------
  // Hak ediş olarak ekleme
  // ---------------------------------------------------------------------------

  /**
   * Tahmini maaşı kişilere hak ediş olarak yazar: fazla mesai dışı kısım
   * "Maaş", fazla mesai "Fazla mesai" kalemine. Aynı dönem için daha önce
   * eklenmiş (silinmemiş) kayıt atlanır, silinmiş olan güncel tutarla geri
   * gelir. Ücret kaydı olmayan ya da tutarı sıfır olan kişi atlanır.
   */
  async accrue(access: Access, dto: AccruePayEstimateDto, now = new Date()) {
    if (!access.has(PAYROLL_MANAGE)) throw new ForbiddenException('Hak ediş ekleme yetkiniz yok.');
    if (dto.entryDate && !parseDay(dto.entryDate)) throw new BadRequestException('Tarih geçersiz.');
    const r = await this.estimate(access, dto, now);
    const wanted = dto.membershipIds?.length ? new Set(dto.membershipIds) : null;
    if (wanted) {
      const known = new Set(r.rows.map((x) => x.membershipId));
      if ([...wanted].some((id) => !known.has(id))) throw new BadRequestException('Seçilen kişilerden biri bu dönemin tahmininde yok.');
    }
    const entryDate = dto.entryDate ?? r.to;
    const label = `${r.from} – ${r.to}`;
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      const actorName = me?.user.fullName ?? '';
      const result = { created: 0, restored: 0, skipped: [] as { membershipId: string; personName: string; reason: string }[] };
      for (const row of r.rows) {
        if (wanted && !wanted.has(row.membershipId)) continue;
        const skip = (reason: string) => result.skipped.push({ membershipId: row.membershipId, personName: row.personName, reason: t(currentLanguage(), reason) });
        if (row.membershipId === access.membershipId && !access.isOwner) {
          skip('Kendi kaydınız');
          continue;
        }
        const m = await tx.membership.findUnique({ where: { id: row.membershipId }, select: { units: { select: { businessId: true, branchId: true } } } });
        if (!m || !coversPerson(access, PAYROLL_MANAGE, expandUnits(m.units, branches))) {
          skip('Yetki alanınızda değil');
          continue;
        }
        if (!row.rate) {
          skip('Ücret kaydı yok');
          continue;
        }
        const parts = accrualParts(row.totals);
        let wrote = false;
        for (const [part, amount, category, title] of [
          ['salary', parts.salary, 'SALARY', 'Tahmini maaş'],
          ['overtime', parts.overtime, 'OVERTIME', 'Tahmini fazla mesai'],
        ] as const) {
          if (amount <= 0) continue;
          const sourceKey = estimateKey(row.membershipId, r.from, r.to, part);
          const existing = await tx.staffLedgerEntry.findUnique({ where: { accountId_sourceKey: { accountId: access.accountId, sourceKey } } });
          if (existing && !existing.deletedAt) continue;
          const data = {
            kind: 'ACCRUAL' as const,
            category,
            amount: Math.min(amount, MAX_STAFF_AMOUNT),
            entryDate: dbDay(entryDate),
            periodStart: dbDay(r.from),
            periodEnd: dbDay(r.to),
            description: `${title} (${label})`,
            source: 'ESTIMATE',
          };
          if (existing) {
            await tx.staffLedgerEntry.update({ where: { id: existing.id }, data: { ...data, deletedAt: null, deletedById: null, deletedByName: null, updatedById: access.membershipId, updatedByName: actorName } });
            result.restored += 1;
          } else {
            await tx.staffLedgerEntry.create({ data: { ...data, accountId: access.accountId, membershipId: row.membershipId, sourceKey, createdById: access.membershipId, createdByName: actorName } });
            result.created += 1;
          }
          wrote = true;
        }
        if (!wrote) skip(parts.salary + parts.overtime <= 0 ? 'Tahmini tutar sıfır' : 'Zaten eklenmiş');
      }
      await audit(tx, access, {
        action: 'pay_estimate.accrued',
        entityType: 'BUSINESS',
        entityId: r.business.id,
        meta: { from: r.from, to: r.to, overtimeMode: r.overtimeMode, created: result.created, restored: result.restored, skipped: result.skipped.length },
      });
      return { from: r.from, to: r.to, days: daysBetween(r.from, r.to).length, ...result };
    });
  }
}
