import { Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { dueDates, ScheduleInput } from '../finance/finance';
import { businessToday, dbDate, requireAny } from '../finance/finance-common';
import { dayOf, ledgerScope, returnedAmounts, tableFile, tl } from '../finance/ledger-common';
import { BankService } from './bank.service';
import { TaxCalendarService } from './tax-calendar.service';
import { addDay, bucketOf, dayStr, INSTRUMENT_LABEL, Instrument, TREASURY_READERS, weekBuckets } from './treasury';
import { TreasuryQueryDto } from './treasury.dto';
import { t, type Lang } from '../i18n/dictionary';
import { labelText, periodText, replyText } from '../i18n/label-text';
import { tmsg } from '../i18n/msg';

type Source = 'INVOICE' | 'CHEQUE' | 'RECURRING' | 'TAX';
interface FlowItem {
  date: string;
  direction: 'IN' | 'OUT';
  source: Source;
  label: string;
  partyName: string | null;
  amount: number;
  link: string | null;
}

const MAX_ITEMS = 300;

/**
 * Hazine: kasa + banka + çek toplu görünümü ve haftalık nakit akışı
 * projeksiyonu. Hiçbir şey saklanmaz; her istekte kaynaklardan hesaplanır.
 */
@Injectable()
export class TreasuryService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly banks: BankService,
    private readonly taxes: TaxCalendarService,
  ) {}

  overview(access: Access, q: TreasuryQueryDto) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, TREASURY_READERS, q.businessId ? { businessId: q.businessId } : {});
      const active = scope.branches.filter((b) => !b.archived);
      const today = active[0] ? businessToday(active[0], this.now()) : dayStr(this.now());
      const weeks = weekBuckets(today, q.weeks ?? 12).map((w) => ({ ...w, label: periodText(w.label) }));
      const end = weeks[weeks.length - 1].end;
      const { businessIds, branchIds } = scope;

      // Kasa: her şubenin son gönderilmiş (ya da onaylı) kapanışının devreden kasası.
      const cashBranches = await Promise.all(
        active.map(async (b) => {
          const c = await tx.cashClosing.findFirst({ where: { branchId: b.id, status: { in: ['SUBMITTED', 'APPROVED'] } }, orderBy: { businessDate: 'desc' }, select: { carryOver: true, businessDate: true } });
          return { branchId: b.id, branchName: b.name, amount: c?.carryOver ?? 0, date: c ? dayOf(c.businessDate) : null };
        }),
      );
      const cashTotal = cashBranches.reduce((a, b) => a + b.amount, 0);

      const bankViews = await this.banks.balances(tx, access, businessIds, branchIds);
      // s-finans: döviz hesapları TL karşılığıyla toplanır; kuru girilmemiş hesap toplama girmez, ayrıca bildirilir.
      const bankTotal = bankViews.reduce((a, b) => a + (b.balanceTry ?? 0), 0);
      const banksWithoutRate = bankViews.filter((b) => b.balanceTry === null).map((b) => b.name);

      // Açık çekler.
      const cheques = await tx.cheque.findMany({ where: { businessId: { in: businessIds }, branchId: { in: branchIds }, status: { in: ['PORTFOLIO', 'ISSUED'] } }, orderBy: { dueDate: 'asc' } });
      const chequeParties = await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(cheques.map((c) => c.partyId))] } }, select: { id: true, name: true } });
      const pn = new Map(chequeParties.map((p) => [p.id, p.name]));
      const chq = { receivedPortfolio: 0, receivedCount: 0, issuedOutstanding: 0, issuedCount: 0 };

      // Açık faturalar (onaylı, kapanmamış).
      const invoices = await tx.ledgerInvoice.findMany({
        where: { businessId: { in: businessIds }, branchId: { in: branchIds }, kind: { in: ['SALES', 'PURCHASE'] }, status: 'APPROVED', isReturn: false, deletedAt: null, partyType: { not: 'BRANCH' } },
        select: { id: true, kind: true, documentNo: true, documentDate: true, dueDate: true, grandTotal: true, party: { select: { name: true, paymentTermDays: true } } },
        take: 20_000,
      });
      const used = invoices.length
        ? await tx.ledgerAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoices.map((i) => i.id) }, payment: { status: 'APPROVED', deletedAt: null } }, _sum: { amount: true } })
        : [];
      const usedOf = new Map(used.map((u) => [u.invoiceId, u._sum.amount ?? 0]));
      const returned = await returnedAmounts(tx, invoices.map((i) => i.id));

      const rows = weeks.map((w) => ({ ...w, inflow: { invoices: 0, cheques: 0, total: 0 }, outflow: { invoices: 0, cheques: 0, recurring: 0, taxes: 0, total: 0 }, net: 0, closing: 0 }));
      const overdue = { inflow: 0, outflow: 0 };
      const receivables = { open: 0, overdue: 0 };
      const payables = { open: 0, overdue: 0 };
      const items: FlowItem[] = [];

      const place = (item: FlowItem, key: 'invoices' | 'cheques' | 'recurring' | 'taxes') => {
        const i = bucketOf(weeks, item.date);
        if (i === null) return;
        if (i < 0) {
          overdue[item.direction === 'IN' ? 'inflow' : 'outflow'] += item.amount;
          return;
        }
        const w = rows[i];
        if (item.direction === 'IN') {
          w.inflow[key as 'invoices' | 'cheques'] += item.amount;
          w.inflow.total += item.amount;
        } else {
          w.outflow[key] += item.amount;
          w.outflow.total += item.amount;
        }
        items.push(item);
      };

      for (const inv of invoices) {
        const open = inv.grandTotal - (usedOf.get(inv.id) ?? 0) - (returned.get(inv.id) ?? 0);
        if (open <= 0) continue;
        // Vadesi yazılmamış faturada carinin ödeme süresi, o da yoksa belge günü esas alınır.
        const due = inv.dueDate ? dayOf(inv.dueDate) : addDay(dayOf(inv.documentDate), inv.party?.paymentTermDays ?? 0);
        const incoming = inv.kind === 'SALES';
        const side = incoming ? receivables : payables;
        side.open += open;
        if (due < today) side.overdue += open;
        place({ date: due, direction: incoming ? 'IN' : 'OUT', source: 'INVOICE', label: replyText(tmsg('Fatura {no}', { no: inv.documentNo })), partyName: inv.party?.name ?? null, amount: open, link: `/panel/finans/faturalar?belge=${inv.id}` }, 'invoices');
      }

      for (const c of cheques) {
        const received = c.direction === 'RECEIVED';
        if (received) {
          chq.receivedPortfolio += c.amount;
          chq.receivedCount += 1;
        } else {
          chq.issuedOutstanding += c.amount;
          chq.issuedCount += 1;
        }
        place(
          { date: dayOf(c.dueDate), direction: received ? 'IN' : 'OUT', source: 'CHEQUE', label: `${labelText(INSTRUMENT_LABEL[c.instrument as Instrument])} ${c.serialNo}`, partyName: pn.get(c.partyId) ?? null, amount: c.amount, link: `/panel/finans/cekler?id=${c.id}` },
          'cheques',
        );
      }

      // Sabit maliyetler: bugünden ufka kadar beklenen ödemeler; ödenmiş / atlanmış olanlar düşer.
      const costs = await tx.recurringCost.findMany({ where: { businessId: { in: businessIds }, branchId: { in: branchIds }, archivedAt: null } });
      if (costs.length) {
        const decided = await tx.recurringCostOccurrence.findMany({
          where: { recurringCostId: { in: costs.map((c) => c.id) }, dueDate: { gte: dbDate(today), lte: dbDate(end) }, status: { not: 'PENDING' } },
          select: { recurringCostId: true, dueDate: true },
        });
        const done = new Set(decided.map((d) => `${d.recurringCostId}|${dayOf(d.dueDate)}`));
        for (const c of costs) {
          const s: ScheduleInput = {
            schedule: c.schedule as ScheduleInput['schedule'],
            monthDays: c.monthDays,
            yearDates: (Array.isArray(c.yearDates) ? c.yearDates : []) as unknown as ScheduleInput['yearDates'],
            startDate: dayOf(c.startDate),
            endDate: c.endDate ? dayOf(c.endDate) : null,
          };
          for (const d of dueDates(s, today, end)) {
            if (done.has(`${c.id}|${d}`)) continue;
            place({ date: d, direction: 'OUT', source: 'RECURRING', label: c.name, partyName: c.supplierName, amount: c.amount, link: '/panel/finans/sabit-maliyetler' }, 'recurring');
          }
        }
      }

      for (const t of await this.taxes.openWithAmount(tx, businessIds, end)) {
        place({ date: dayOf(t.dueDate), direction: 'OUT', source: 'TAX', label: t.title, partyName: null, amount: t.amount ?? 0, link: '/panel/finans/vergi-takvimi' }, 'taxes');
      }

      const position = cashTotal + bankTotal + chq.receivedPortfolio - chq.issuedOutstanding;
      let running = position;
      let lowest: { week: string; amount: number } | null = null;
      for (const w of rows) {
        // Çekler pozisyonun içinde: projeksiyonda yeniden sayılmaz, yalnız vadeye göre gösterilir.
        w.net = w.inflow.invoices - (w.outflow.invoices + w.outflow.recurring + w.outflow.taxes);
        running += w.net;
        w.closing = running;
        if (!lowest || running < lowest.amount) lowest = { week: w.label, amount: running };
      }
      items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);

      return {
        asOf: today,
        businessId: q.businessId ?? null,
        cash: { total: cashTotal, branches: cashBranches },
        banks: { total: bankTotal, withoutRate: banksWithoutRate, accounts: bankViews.map((b) => ({ id: b.id, name: b.name, balance: b.balanceTry ?? 0, currency: b.currency, balanceFx: b.currency === 'TRY' ? null : b.balance, fxRate: b.fxRate, lastLineDate: b.lastLineDate })) },
        cheques: chq,
        receivables,
        payables,
        position,
        overdue,
        weeks: rows,
        items: items.slice(0, MAX_ITEMS),
        lowestClosing: lowest,
      };
    });
  }

  async export(access: Access, q: TreasuryQueryDto, lang: Lang = 'tr') {
    const ov = await this.overview(access, q);
    return tableFile(
      q.format,
      `nakit-akisi-${ov.asOf}`,
      t(lang, 'Nakit akışı'),
      [
        { header: t(lang, 'Hafta'), value: (w: (typeof ov.weeks)[number]) => w.label, width: 18 },
        { header: t(lang, 'Başlangıç'), value: (w) => w.start, width: 12 },
        { header: t(lang, 'Tahsil edilecek fatura'), value: (w) => tl(w.inflow.invoices), width: 16 },
        { header: t(lang, 'Vadeli alınan çek'), value: (w) => tl(w.inflow.cheques), width: 16 },
        { header: t(lang, 'Ödenecek fatura'), value: (w) => tl(w.outflow.invoices), width: 16 },
        { header: t(lang, 'Vadeli verilen çek'), value: (w) => tl(w.outflow.cheques), width: 16 },
        { header: t(lang, 'Sabit maliyet'), value: (w) => tl(w.outflow.recurring), width: 14 },
        { header: t(lang, 'Vergi'), value: (w) => tl(w.outflow.taxes), width: 12 },
        { header: t(lang, 'Net'), value: (w) => tl(w.net), width: 14 },
        { header: t(lang, 'Kapanış'), value: (w) => tl(w.closing), width: 14 },
      ],
      ov.weeks,
      { weeks: ov.weeks.length, businessId: q.businessId ?? null, position: ov.position },
    );
  }
}
