import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { EINVOICE_READERS } from './e-belge/einvoice.service';
import { dayOf, plusDays } from './finance';
import { actorName, businessToday, coveredBranch, dbDate, FinBranch, requireAny, visibleBranches } from './finance-common';
import { LEDGER_READERS, PARTY_WRITERS } from './ledger-common';
import { ExpectedInvoiceDto, SummaryQueryDto } from './ledger.dto';
import { EnteredInvoice, graceOf, median, missingInvoice, MissingInvoice } from './missing-invoices';

/** Üç ayda bir gelen faturada da dört örnek görülsün. */
const LOOKBACK_DAYS = 400;
const keyOf = (r: { branchId: string; partyId: string | null }) => `${r.branchId}|${r.partyId}`;

interface Found extends MissingInvoice {
  branch: FinBranch;
  partyId: string;
  name: string;
  phone: string | null;
  taxId: string | null;
  /** Son faturadan sonra doğrudan gider yazılmış en yeni gün. */
  expenseDay: string | null;
  lastInvoice: string;
  /** Dönemi kapatmayacak kadar küçük, son faturadan sonra yazılmış en yeni gider: mevsimlik düşen fatura bu olabilir. */
  smallExpense: { day: string; amount: number } | null;
  /** Hepsi, en yenisi önce: birden çok dönem gidere yazılmış olabilir. */
  smallExpenses: { day: string; amount: number }[];
}

/** Girilmesi unutulan düzenli alış faturası: docs/sozlesme/girilmeyen-fatura.md. */
@Injectable()
export class MissingInvoicesService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  list(access: Access, q: SummaryQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, LEDGER_READERS, q);
      const { found, stopped } = await this.find(tx, branches);
      const inbox = await this.inbox(tx, access, found);
      const deliveries = await this.deliveries(tx, found);
      const items = found
        .map(({ branch, taxId: _taxId, throughDay: _through, lastInvoice, ...f }) => ({
          ...f,
          lastDay: lastInvoice,
          branchId: branch.id,
          branchName: branch.name,
          amount: f.usualAmount * f.missed,
          deliveries: deliveries.get(keyOf({ branchId: branch.id, partyId: f.partyId })) ?? 0,
          inbox: inbox.get(keyOf({ branchId: branch.id, partyId: f.partyId })) ?? null,
          canCreate: access.coversBranch('INVOICE_CREATE', branch),
          canDecide: PARTY_WRITERS.some((p) => access.coversBranch(p, branch)),
        }))
        .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'tr') || a.branchName.localeCompare(b.branchName, 'tr'));
      return {
        items,
        total: items.reduce((a, i) => a + i.amount, 0),
        stopped: stopped.map(({ branch, ...s }) => ({ ...s, branchId: branch.id, branchName: branch.name, canDecide: PARTY_WRITERS.some((p) => access.coversBranch(p, branch)) })),
      };
    });
  }

  /** `SKIP`: bu dönem gelmeyecek. `STOP`: artık beklenmiyor. `EXPECT`: karar geri alınır. */
  decide(access: Access, dto: ExpectedInvoiceDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, PARTY_WRITERS);
      const party = await tx.ledgerParty.findFirst({ where: { id: dto.partyId, businessId: branch.businessId }, select: { id: true, name: true } });
      if (!party) throw new NotFoundException('Cari kart bulunamadı.');
      const where = { accountId_branchId_partyId: { accountId: access.accountId, branchId: branch.id, partyId: party.id } };
      if (dto.decision === 'EXPECT') {
        const { count } = await tx.ledgerExpectedInvoice.deleteMany({ where: { branchId: branch.id, partyId: party.id } });
        if (!count) return { ok: true };
      } else {
        const miss = (await this.find(tx, [branch], party.id)).found[0];
        // Ekran açıkken fatura girilmiş ya da başkası karar vermiş olabilir.
        if (!miss || miss.expectedDay !== dto.expectedDay) {
          throw new ConflictException({ statusCode: 409, code: 'EXPECTATION_CHANGED', message: 'Bu tedarikçinin faturası girilmiş ya da başka karar verilmiş. Liste yenilendi, yeniden bakın.' });
        }
        const data = {
          lastDay: dbDate(miss.lastDay),
          skippedTo: dto.decision === 'SKIP' ? dbDate(miss.throughDay) : null,
          decidedById: access.userId,
          decidedByName: await actorName(tx, access),
          decidedAt: this.now(),
        };
        await tx.ledgerExpectedInvoice.upsert({ where, create: { accountId: access.accountId, branchId: branch.id, partyId: party.id, ...data }, update: data });
      }
      await audit(tx, access, { action: 'ledger.expected_invoice_decided', entityType: 'LedgerParty', entityId: party.id, meta: { branchId: branch.id, decision: dto.decision, name: party.name } });
      return { ok: true };
    });
  }

  private async find(tx: Tx, branches: FinBranch[], partyId?: string) {
    const out = { found: [] as Found[], stopped: [] as { branch: FinBranch; partyId: string; name: string; lastDay: string; decidedByName: string; decidedAt: string }[] };
    if (!branches.length) return out;
    const branchIds = branches.map((b) => b.id);
    const now = this.now();
    const since = dbDate(plusDays(dayOf(now), -LOOKBACK_DAYS));
    // Taslak ve onay bekleyen de girilmiştir; reddedilen ve iptal edilen yok sayılır.
    const groups = await tx.ledgerInvoice.groupBy({
      by: ['branchId', 'partyId', 'documentDate'],
      where: {
        branchId: { in: branchIds },
        partyId: partyId ?? { not: null },
        partyType: 'SUPPLIER',
        kind: 'PURCHASE',
        isReturn: false,
        deletedAt: null,
        status: { in: ['DRAFT', 'PENDING', 'APPROVED'] },
        documentDate: { gte: since },
      },
      _sum: { grandTotal: true },
    });
    const byPair = new Map<string, EnteredInvoice[]>();
    for (const g of groups) {
      const list = byPair.get(keyOf(g)) ?? [];
      list.push({ day: dayOf(g.documentDate), amount: g._sum.grandTotal ?? 0 });
      byPair.set(keyOf(g), list);
    }
    const partyIds = [...new Set(groups.map((g) => g.partyId!))];
    if (!partyIds.length) return out;
    const pairWhere = { branchId: { in: branchIds }, supplierId: { in: partyIds } };
    const [parties, decisions, recurring, expenses] = await Promise.all([
      tx.ledgerParty.findMany({ where: { id: { in: partyIds }, archivedAt: null }, select: { id: true, name: true, phone: true, taxId: true } }),
      tx.ledgerExpectedInvoice.findMany({ where: { branchId: { in: branchIds }, partyId: { in: partyIds } } }),
      tx.recurringCost.findMany({ where: { ...pairWhere, archivedAt: null, OR: [{ endDate: null }, { endDate: { gte: dbDate(dayOf(now)) } }] }, select: { branchId: true, supplierId: true } }),
      tx.expense.groupBy({ by: ['branchId', 'supplierId', 'businessDate'], where: { ...pairWhere, invoiceId: null, deletedAt: null, businessDate: { gte: since } }, _sum: { amount: true } }),
    ]);
    const partyOf = new Map(parties.map((p) => [p.id, p]));
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const decided = new Map(decisions.map((d) => [keyOf(d), d]));
    // Sabit maliyetin kendi takvimi ve uyarısı var.
    const followed = new Set(recurring.map((r) => keyOf({ branchId: r.branchId, partyId: r.supplierId })));
    const spent = new Map<string, EnteredInvoice[]>();
    for (const e of expenses) {
      const key = keyOf({ branchId: e.branchId, partyId: e.supplierId });
      spent.set(key, [...(spent.get(key) ?? []), { day: dayOf(e.businessDate), amount: e._sum.amount ?? 0 }]);
    }
    for (const [key, list] of byPair) {
      const [branchId, id] = key.split('|');
      const party = partyOf.get(id);
      if (!party || followed.has(key)) continue;
      const branch = branchOf.get(branchId)!;
      const d = decided.get(key);
      const last = list.reduce((a, i) => (i.day > a ? i.day : a), '');
      if (d && !d.skippedTo && last <= dayOf(d.lastDay)) {
        out.stopped.push({ branch, partyId: id, name: party.name, lastDay: last, decidedByName: d.decidedByName, decidedAt: d.decidedAt.toISOString() });
        continue;
      }
      // Fatura yerine doğrudan gider yazılan dönemin parası kayda girmiştir: o dönem eksik sayılmaz.
      const today = businessToday(branch, now);
      // Aynı firmadan küçük bir alış (fiş) o dönemin faturası değildir.
      const usual = median([...list].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 6).map((i) => i.amount));
      const after = (spent.get(key) ?? []).filter((e) => e.day > last && e.day <= today);
      const direct = after.filter((e) => e.amount >= usual / 2);
      const miss = missingInvoice([...list, ...direct], today, d?.skippedTo ? dayOf(d.skippedTo) : null);
      if (!miss) continue;
      const small = after.filter((e) => e.amount < usual / 2 && e.day > miss.lastDay).sort((a, b) => b.day.localeCompare(a.day));
      out.found.push({ ...miss, smallExpense: small[0] ?? null, smallExpenses: small, expenseDay: miss.lastDay > last ? miss.lastDay : null, lastInvoice: last, branch, partyId: id, name: party.name, phone: party.phone, taxId: party.taxId });
    }
    return out;
  }

  /**
   * Son kayıttan sonra kesilmiş, aktarılmayı bekleyen en eski e-fatura: eksik olan belge zaten kutudadır.
   * `shared`: tedarikçi işletmenin başka şubesine de kesiyor; e-fatura o şubenin olabilir.
   */
  private async inbox(tx: Tx, access: Access, found: Found[]) {
    const out = new Map<string, { id: string; documentNo: string; day: string; amount: number; currency: string; shared: boolean }>();
    const mine = found.filter((f) => EINVOICE_READERS.some((p) => access.coversBranch(p, f.branch)));
    if (!mine.length) return out;
    const taxIds = mine.flatMap((f) => (f.taxId ? [f.taxId] : []));
    const businessId = { in: [...new Set(mine.map((f) => f.branch.businessId))] };
    const first = mine.reduce((a, f) => (f.lastDay < a ? f.lastDay : a), mine[0].lastDay);
    const buyers = await tx.ledgerInvoice.groupBy({
      by: ['partyId', 'branchId'],
      where: { businessId, partyId: { in: mine.map((f) => f.partyId) }, kind: 'PURCHASE', isReturn: false, deletedAt: null, status: { in: ['DRAFT', 'PENDING', 'APPROVED'] }, documentDate: { gte: dbDate(plusDays(dayOf(this.now()), -LOOKBACK_DAYS)) } },
    });
    const rows = await tx.incomingEInvoice.findMany({
      where: { businessId, status: 'NEW', responseStatus: { not: 'REJECTED' }, issueDate: { gt: dbDate(first) }, OR: [{ partyId: { in: mine.map((f) => f.partyId) } }, { senderTaxId: { in: taxIds } }] },
      orderBy: [{ issueDate: 'asc' }, { id: 'asc' }],
      take: 500,
      select: { id: true, businessId: true, partyId: true, senderTaxId: true, documentNo: true, issueDate: true, payableAmount: true, currency: true },
    });
    for (const f of mine) {
      // Gider faturadan birkaç gün önce yazılmış olabilir: o dönemin e-faturası önerilirse para iki kez yazılır.
      const after = f.expenseDay ? plusDays(f.lastDay, graceOf(f.everyDays)) : f.lastDay;
      const r = rows.find((x) => x.businessId === f.branch.businessId && (x.partyId === f.partyId || (!!f.taxId && x.senderTaxId === f.taxId)) && dayOf(x.issueDate) > after);
      if (r) out.set(keyOf({ branchId: f.branch.id, partyId: f.partyId }), { id: r.id, documentNo: r.documentNo, day: dayOf(r.issueDate), amount: r.payableAmount, currency: r.currency, shared: buyers.some((b) => b.partyId === f.partyId && b.branchId !== f.branch.id) });
    }
    return out;
  }

  /** Son kayıttan sonra mal geldi mi: faturaya bağlanmamış stok girişi ve irsaliye günleri. */
  private async deliveries(tx: Tx, found: Found[]) {
    const days = new Map<string, Set<string>>();
    if (!found.length) return new Map<string, number>();
    const branchId = { in: [...new Set(found.map((f) => f.branch.id))] };
    const partyId = { in: [...new Set(found.map((f) => f.partyId))] };
    const since = dbDate(found.reduce((a, f) => (f.lastDay < a ? f.lastDay : a), found[0].lastDay));
    const [entries, notes] = await Promise.all([
      tx.stockEntry.groupBy({ by: ['branchId', 'supplierId', 'entryDate'], where: { branchId, supplierId: partyId, invoiceId: null, status: 'ACTIVE', entryDate: { gt: since } } }),
      tx.ledgerInvoice.groupBy({ by: ['branchId', 'partyId', 'documentDate'], where: { branchId, partyId, kind: 'DISPATCH', deletedAt: null, status: { in: ['DRAFT', 'PENDING', 'APPROVED'] }, documentDate: { gt: since } } }),
    ]);
    const lastDay = new Map(found.map((f) => [keyOf({ branchId: f.branch.id, partyId: f.partyId }), f.lastDay]));
    const add = (key: string, day: string) => {
      const last = lastDay.get(key);
      if (!last || day <= last) return;
      days.set(key, (days.get(key) ?? new Set()).add(day));
    };
    for (const e of entries) add(keyOf({ branchId: e.branchId, partyId: e.supplierId }), dayOf(e.entryDate));
    for (const n of notes) add(keyOf(n), dayOf(n.documentDate));
    return new Map([...days].map(([k, v]) => [k, v.size]));
  }
}
