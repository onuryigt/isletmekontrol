import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { ID_FILTER_LIMIT } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { requireAny } from './finance-common';
import { changePct, INVOICE_KIND_LABEL, InvoiceKind, readBreakdown, VatBucket } from './ledger';
import { dateWhere, dayOf, LEDGER_READERS, LedgerFile, ledgerScope, monthStartOf, nameKey, openRange, ownersWithTag, productNameForms, tableFile, tagsOf, tl } from './ledger-common';
import { InvoiceLineQueryDto, LedgerBusinessQueryDto, VatReportQueryDto } from './ledger.dto';
import { t, type Lang } from '../i18n/dictionary';
import { trContains, trNameKey } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const LINE_INCLUDE = {
  invoice: {
    select: {
      id: true,
      kind: true,
      isReturn: true,
      documentNo: true,
      documentDate: true,
      createdAt: true,
      partyId: true,
      party: { select: { name: true } },
      counterBranch: { select: { name: true } },
      branch: { select: { name: true } },
    },
  },
} satisfies Prisma.LedgerInvoiceLineInclude;

type LineRow = Prisma.LedgerInvoiceLineGetPayload<{ include: typeof LINE_INCLUDE }>;

const LIST_LIMIT = 1000;
const EXPORT_LIMIT = 20_000;
const VAT_SCAN = 20_000;

/** KDV hariç birim fiyat (kuruş, iki ondalık): satır iskontosu düşülmüş tutar / miktar. */
const unitNetOf = (l: { net: number; quantity: Prisma.Decimal | number }) => {
  const q = Number(l.quantity);
  return q > 0 ? Math.round((l.net / q) * 100) / 100 : 0;
};

/** Fatura kalemleri listesi, fiyat geçmişi ve KDV raporları. Yalnızca onaylı belgeler girer. */
@Injectable()
export class LedgerReportsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Fatura kalemleri
  // -------------------------------------------------------------------------

  /** Süzgecin koşulu. Etiketli kimlikler koşula sığmayacak kadar çoksa `keep` döner, okunan kalemler onunla süzülür. */
  private async lineWhere(tx: Tx, branchIds: string[], q: InvoiceLineQueryDto): Promise<{ where: Prisma.LedgerInvoiceLineWhereInput; keep: ((l: { id: string; invoiceId: string }) => boolean) | null }> {
    const range = openRange(q.from, q.to);
    const term = q.q?.trim();
    let tagged: Prisma.LedgerInvoiceLineWhereInput = {};
    let keep: ((l: { id: string; invoiceId: string }) => boolean) | null = null;
    if (q.tagId) {
      const [lineIds, invoiceIds] = await Promise.all([ownersWithTag(tx, 'INVOICE_LINE', q.tagId), ownersWithTag(tx, 'INVOICE', q.tagId)]);
      if (lineIds.length + invoiceIds.length <= ID_FILTER_LIMIT) tagged = { OR: [{ id: { in: lineIds } }, { invoiceId: { in: invoiceIds } }] };
      else {
        const [lines, invoices] = [new Set(lineIds), new Set(invoiceIds)];
        keep = (l) => lines.has(l.id) || invoices.has(l.invoiceId);
      }
    }
    const where: Prisma.LedgerInvoiceLineWhereInput = {
      invoice: {
        branchId: { in: branchIds },
        deletedAt: null,
        status: 'APPROVED',
        kind: q.kind ?? { in: ['PURCHASE', 'SALES', 'DISPATCH'] },
        ...(dateWhere(range) ? { documentDate: dateWhere(range) } : {}),
        ...(q.partyId ? { partyId: q.partyId } : {}),
      },
      ...(q.vatRate !== undefined ? { vatRate: q.vatRate } : {}),
      ...(q.productName ? { productName: { in: await productNameForms(tx, [q.productName], Prisma.sql`i.branch_id = ANY(${branchIds}::uuid[])`) } } : {}),
      AND: [
        tagged,
        term
          ? {
              OR: [
                trContains('productName', term),
                { invoice: trContains('documentNo', term) },
              ],
            }
          : {},
      ],
    };
    return { where, keep };
  }

  /**
   * Her satırın, aynı cariden aynı ürünün bir önceki alımına göre fiyat
   * değişimi: aynı ürün adı (`nameKey` gibi büyük-küçük harf ve boşluk
   * ayırmadan) ve aynı cari.
   */
  private async previousPrices(tx: Tx, access: Access, branchIds: string[], rows: LineRow[]): Promise<Map<string, { unitNet: number; date: string }>> {
    const names = [...new Set(rows.map((r) => r.productName))];
    const parties = [...new Set(rows.map((r) => r.invoice.partyId).filter((p): p is string => !!p))];
    if (!names.length || !parties.length) return new Map();
    // Dizilerin boyu her çağrıda değişir: hazır (genel) plan 10 elemana göre seçilir ve binlerce kalemde dakikalar sürer.
    await tx.$executeRaw`SET LOCAL plan_cache_mode = force_custom_plan`;
    const history = await tx.$queryRaw<{ id: string; net: number; quantity: number; date: Date }[]>(Prisma.sql`
      SELECT id, net, quantity, date FROM (
        SELECT l.id, LAG(l.net) OVER w AS net, (LAG(l.quantity) OVER w)::float8 AS quantity, LAG(i.document_date) OVER w AS date
        FROM ledger_invoice_lines l JOIN ledger_invoices i ON i.id = l.invoice_id AND i.account_id = l.account_id
        WHERE l.account_id = ${access.accountId}::uuid AND i.branch_id = ANY(${branchIds}::uuid[]) AND i.party_id = ANY(${parties}::uuid[])
          AND i.deleted_at IS NULL AND i.status = 'APPROVED' AND NOT i.is_return
          AND ${trNameKey(Prisma.sql`l.product_name`)} IN (SELECT ${trNameKey(Prisma.sql`n`)} FROM unnest(${names}::text[]) n)
        WINDOW w AS (PARTITION BY i.party_id, i.kind, ${trNameKey(Prisma.sql`l.product_name`)} ORDER BY i.document_date, i.created_at, l.sort_order)
      ) h WHERE date IS NOT NULL AND id = ANY(${rows.map((r) => r.id)}::uuid[])`);
    return new Map(history.map((h) => [h.id, { unitNet: unitNetOf(h), date: dayOf(h.date) }]));
  }

  private async lineRows(tx: Tx, access: Access, q: InvoiceLineQueryDto, limit: number) {
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId, branchId: q.branchId });
    const { where, keep } = await this.lineWhere(tx, scope.branchIds, q);
    const orderBy: Prisma.LedgerInvoiceLineOrderByWithRelationInput[] = [{ invoice: { documentDate: 'desc' } }, { invoice: { createdAt: 'desc' } }, { sortOrder: 'asc' }];
    // Uzun etikette aday kalemler bir kez okunur; toplamlar da bu listeden alınır.
    const kept = keep ? (await tx.ledgerInvoiceLine.findMany({ where, select: { id: true, invoiceId: true, base: true, vat: true, total: true }, orderBy })).filter(keep) : null;
    const found = await tx.ledgerInvoiceLine.findMany({ where: kept ? { id: { in: kept.slice(0, limit + 1).map((l) => l.id) } } : where, orderBy, take: limit + 1 });
    const lines = found.slice(0, limit);
    // Belgeler `include` ile değil kimlikle okunur: Prisma binlerce (hesap, belge) çiftini PostgreSQL'in kabul etmeyeceği uzunlukta yazar.
    const invoices = await tx.ledgerInvoice.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.invoiceId))] } }, ...LINE_INCLUDE.invoice });
    const invoiceOf = new Map(invoices.map((i) => [i.id, i]));
    const rows: LineRow[] = lines.flatMap((l) => (invoiceOf.has(l.invoiceId) ? [{ ...l, invoice: invoiceOf.get(l.invoiceId)! }] : []));
    const [tags, previous] = await Promise.all([tagsOf(tx, 'INVOICE_LINE', rows.map((r) => r.id)), this.previousPrices(tx, access, scope.branchIds, rows)]);
    const items = rows.map((l) => {
      const sign = l.invoice.isReturn ? -1 : 1;
      const unitNet = unitNetOf(l);
      const prev = previous.get(l.id) ?? null;
      return {
        id: l.id,
        invoiceId: l.invoiceId,
        documentNo: l.invoice.documentNo,
        documentDate: dayOf(l.invoice.documentDate),
        kind: l.invoice.kind as InvoiceKind,
        kindLabel: `${labelText(INVOICE_KIND_LABEL[l.invoice.kind as InvoiceKind])}${l.invoice.isReturn ? ` (${labelText('iade')})` : ''}`,
        isReturn: l.invoice.isReturn,
        partyId: l.invoice.partyId,
        partyName: l.invoice.party?.name ?? l.invoice.counterBranch?.name ?? null,
        branchName: l.invoice.branch.name,
        productName: l.productName,
        /** u-muhasebe A14: satırın bağlı olduğu stok kartı (fiyat geçmişinde kart bazında karşılaştırma). */
        stockProductId: l.stockProductId ?? null,
        quantity: Number(l.quantity),
        unit: l.unit,
        /** KDV hariç, satır iskontosu düşülmüş birim fiyat (kuruş). */
        unitNet,
        vatRate: l.vatRate,
        base: sign * l.base,
        vat: sign * l.vat,
        total: sign * l.total,
        previousUnitNet: prev?.unitNet ?? null,
        previousDate: prev?.date ?? null,
        changePct: prev && !l.invoice.isReturn ? changePct(unitNet, prev.unitNet) : null,
        tags: tags.get(l.id) ?? [],
      };
    });
    return { where, kept, items, truncated: found.length > limit };
  }

  /** Koşula uyan kalemlerin sayısı ve tutarları; iade satırları toplamdan düşülür. `kept` doluysa kalemler okunmuştur, yalnız iade belgeleri sorulur. */
  private async lineTotals(tx: Tx, where: Prisma.LedgerInvoiceLineWhereInput, kept: { invoiceId: string; base: number; vat: number; total: number }[] | null) {
    const sums = { count: 0, base: 0, vat: 0, total: 0 };
    if (kept) {
      const returns = new Set((await tx.ledgerInvoice.findMany({ where: { AND: [where.invoice as Prisma.LedgerInvoiceWhereInput, { isReturn: true }] }, select: { id: true } })).map((i) => i.id));
      for (const l of kept) {
        const sign = returns.has(l.invoiceId) ? -1 : 1;
        sums.count += 1;
        for (const k of ['base', 'vat', 'total'] as const) sums[k] += sign * l[k];
      }
      return sums;
    }
    for (const isReturn of [false, true]) {
      const a = await tx.ledgerInvoiceLine.aggregate({ where: { AND: [where, { invoice: { isReturn } }] }, _sum: { base: true, vat: true, total: true }, _count: { _all: true } });
      sums.count += a._count._all;
      for (const k of ['base', 'vat', 'total'] as const) sums[k] += (isReturn ? -1 : 1) * (a._sum[k] ?? 0);
    }
    return sums;
  }

  /** Onaylı faturaların kalemleri: süzgeçler, toplamlar ve bir önceki alıma göre fiyat değişimi. */
  lines(access: Access, q: InvoiceLineQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { where, kept, items, truncated } = await this.lineRows(tx, access, q, LIST_LIMIT);
      return { items, truncated, totals: await this.lineTotals(tx, where, kept) };
    }, { timeoutMs: 15_000 });
  }

  async linesExport(access: Access, q: InvoiceLineQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const { items, truncated } = await this.db.run(access, (tx) => this.lineRows(tx, access, q, EXPORT_LIMIT), { timeoutMs: 30_000 });
    type Row = (typeof items)[number];
    const file = tableFile<Row>(
      q.format,
      `fatura-kalemleri${q.from ? `-${q.from}` : ''}${q.to ? `_${q.to}` : ''}`,
      t(lang, 'Fatura kalemleri'),
      [
        { header: t(lang, 'Tarih'), value: (r) => r.documentDate, width: 12 },
        { header: t(lang, 'Tür'), value: (r) => r.kindLabel, width: 18 },
        { header: t(lang, 'Belge no'), value: (r) => r.documentNo, width: 18 },
        { header: t(lang, 'Cari'), value: (r) => r.partyName, width: 28 },
        { header: t(lang, 'Şube'), value: (r) => r.branchName, width: 18 },
        { header: t(lang, 'Ürün'), value: (r) => r.productName, width: 30 },
        { header: t(lang, 'Miktar'), value: (r) => r.quantity, width: 10 },
        { header: t(lang, 'Birim'), value: (r) => r.unit, width: 10 },
        { header: t(lang, 'Birim fiyat (TL, KDV hariç)'), value: (r) => r.unitNet / 100, width: 22 },
        { header: t(lang, 'Önceki fiyat (TL)'), value: (r) => (r.previousUnitNet === null ? null : r.previousUnitNet / 100), width: 18 },
        { header: t(lang, 'Değişim (%)'), value: (r) => r.changePct, width: 12 },
        { header: t(lang, 'KDV (%)'), value: (r) => r.vatRate, width: 10 },
        { header: t(lang, 'Matrah (TL)'), value: (r) => tl(r.base), width: 14 },
        { header: t(lang, 'KDV (TL)'), value: (r) => tl(r.vat), width: 14 },
        { header: t(lang, 'Toplam (TL)'), value: (r) => tl(r.total), width: 14 },
        { header: t(lang, 'Etiketler'), value: (r) => r.tags.map((t) => t.name).join(', '), width: 22 },
      ],
      items,
      { from: q.from ?? null, to: q.to ?? null, kind: q.kind ?? null, partyId: q.partyId ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: items.length, truncated },
      truncated ? [t(lang, 'Süzgece uyan {limit} kalemden fazlası var; yalnız en yeni {limit} kalem alındı. Tarih aralığını daraltın.', { limit: EXPORT_LIMIT })] : undefined,
    );
    return { ...file, truncated };
  }

  /**
   * Bir ürünün fiyat geçmişi: tedarikçi bazında son fiyat, önceki fiyata
   * göre değişim, en düşük ve en yüksek fiyat; tedarikçiler son fiyata göre
   * ucuzdan pahalıya sıralanır.
   */
  priceHistory(access: Access, q: InvoiceLineQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const name = q.productName?.trim();
      if (!name && !q.stockProductId) throw new NotFoundException('Ürün adı ya da stok kartı gerekli.');
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId, branchId: q.branchId });
      const range = openRange(q.from, q.to);
      // u-muhasebe A14: stok kartına göre karşılaştırmada tedarikçilerin farklı ürün adları birlikte gelir.
      const stock = q.stockProductId ? await tx.stockProduct.findFirst({ where: { id: q.stockProductId }, select: { id: true, name: true, businessId: true } }) : null;
      if (q.stockProductId && (!stock || !scope.businessIds.includes(stock.businessId))) throw new NotFoundException('Stok kartı bulunamadı.');
      const rows = await tx.ledgerInvoiceLine.findMany({
        where: {
          ...(stock ? { stockProductId: stock.id } : { productName: { in: await productNameForms(tx, [name as string], Prisma.sql`i.branch_id = ANY(${scope.branchIds}::uuid[])`) } }),
          invoice: {
            branchId: { in: scope.branchIds },
            deletedAt: null,
            status: 'APPROVED',
            isReturn: false,
            kind: q.kind ?? 'PURCHASE',
            ...(dateWhere(range) ? { documentDate: dateWhere(range) } : {}),
            ...(q.partyId ? { partyId: q.partyId } : {}),
          },
        },
        include: LINE_INCLUDE,
        orderBy: [{ invoice: { documentDate: 'asc' } }, { invoice: { createdAt: 'asc' } }],
        take: 2000,
      });
      const groups = new Map<string, { partyId: string | null; partyName: string; names: Set<string>; points: { date: string; unitNet: number; quantity: number; unit: string; invoiceId: string; documentNo: string; productName: string }[] }>();
      const stockIds = new Map<string, number>();
      for (const l of rows) {
        const key = l.invoice.partyId ?? `b:${l.invoice.counterBranch?.name ?? ''}`;
        const g = groups.get(key) ?? { partyId: l.invoice.partyId, partyName: l.invoice.party?.name ?? l.invoice.counterBranch?.name ?? '', names: new Set<string>(), points: [] };
        g.points.push({ date: dayOf(l.invoice.documentDate), unitNet: unitNetOf(l), quantity: Number(l.quantity), unit: l.unit, invoiceId: l.invoiceId, documentNo: l.invoice.documentNo, productName: l.productName });
        g.names.add(l.productName);
        groups.set(key, g);
        if (l.stockProductId) stockIds.set(l.stockProductId, (stockIds.get(l.stockProductId) ?? 0) + 1);
      }
      const suppliers = [...groups.values()]
        .map((g) => {
          const prices = g.points.map((p) => p.unitNet);
          const last = g.points[g.points.length - 1];
          const prev = g.points.length > 1 ? g.points[g.points.length - 2] : null;
          return {
            partyId: g.partyId,
            partyName: g.partyName,
            count: g.points.length,
            lastPrice: last.unitNet,
            lastDate: last.date,
            unit: last.unit,
            previousPrice: prev?.unitNet ?? null,
            changePct: changePct(last.unitNet, prev?.unitNet),
            minPrice: Math.min(...prices),
            maxPrice: Math.max(...prices),
            names: [...g.names],
            points: g.points,
          };
        })
        .sort((a, b) => a.lastPrice - b.lastPrice);
      const floor = suppliers[0]?.lastPrice ?? 0;
      // Bu ad bir stok kartına bağlıysa ekranda "stok kartına göre karşılaştır" seçeneği çıkar.
      const linked = !stock && stockIds.size
        ? await tx.stockProduct.findMany({ where: { id: { in: [...stockIds.keys()] } }, select: { id: true, name: true } })
        : [];
      return {
        productName: stock ? stock.name : (name as string),
        stockProductId: stock?.id ?? null,
        stockProducts: linked.map((p) => ({ id: p.id, name: p.name, count: stockIds.get(p.id) ?? 0 })).sort((a, b) => b.count - a.count),
        suppliers: suppliers.map((x) => ({ ...x, aboveCheapestPct: suppliers.length > 1 && floor > 0 ? changePct(x.lastPrice, floor) : null })),
        cheapest: suppliers.length > 1 ? suppliers[0].partyName : null,
      };
    });
  }

  /**
   * Kalem girerken öneri: bu cariden daha önce alınan ürünler, son birim
   * fiyatları ve bir önceki fiyat. Form, yazılan fiyatla farkı buradan gösterir.
   */
  priceHints(access: Access, partyId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const party = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { businessId: true } });
      if (!party) throw new NotFoundException('Cari kart bulunamadı.');
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: party.businessId });
      const rows = await tx.ledgerInvoiceLine.findMany({
        where: { invoice: { partyId, branchId: { in: scope.branchIds }, deletedAt: null, status: 'APPROVED', isReturn: false, kind: { in: ['PURCHASE', 'SALES'] } } },
        select: { productName: true, unit: true, unitPrice: true, vatIncluded: true, vatRate: true, vatGroupId: true, net: true, quantity: true, invoice: { select: { documentDate: true } } },
        orderBy: [{ invoice: { documentDate: 'desc' } }, { invoice: { createdAt: 'desc' } }],
        take: 3000,
      });
      const seen = new Map<string, { productName: string; unit: string; unitPrice: number; vatIncluded: boolean; vatRate: number; vatGroupId: string | null; unitNet: number; date: string; previousUnitNet: number | null }>();
      for (const r of rows) {
        const key = nameKey(r.productName);
        const cur = seen.get(key);
        if (!cur) {
          seen.set(key, {
            productName: r.productName,
            unit: r.unit,
            unitPrice: Number(r.unitPrice),
            vatIncluded: r.vatIncluded,
            vatRate: r.vatRate,
            vatGroupId: r.vatGroupId,
            unitNet: unitNetOf(r),
            date: dayOf(r.invoice.documentDate),
            previousUnitNet: null,
          });
        } else if (cur.previousUnitNet === null) cur.previousUnitNet = unitNetOf(r);
      }
      return { items: [...seen.values()].slice(0, 500).sort((a, b) => a.productName.localeCompare(b.productName, 'tr')) };
    });
  }

  /** Ürün adı önerileri: işletmede daha önce faturalarda geçen adlar. */
  productNames(access: Access, q: LedgerBusinessQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const rows = await tx.ledgerInvoiceLine.findMany({
        where: { invoice: { branchId: { in: scope.branchIds }, deletedAt: null } },
        select: { productName: true },
        distinct: ['productName'],
        orderBy: { productName: 'asc' },
        take: 2000,
      });
      return { items: rows.map((r) => r.productName) };
    });
  }

  // -------------------------------------------------------------------------
  // KDV raporları
  // -------------------------------------------------------------------------

  private async vatData(tx: Tx, access: Access, q: VatReportQueryDto) {
    const scope = await ledgerScope(tx, access, ['FINANCE_VIEW'], { businessId: q.businessId, branchId: q.branchId });
    const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
    // Süzgeç verilmediyse içinde bulunulan ay. Aralığın üst sınırı yoktur.
    const range = q.from || q.to ? openRange(q.from, q.to) : { from: monthStartOf(today), to: today };
    const found = await tx.ledgerInvoice.findMany({
      where: {
        branchId: { in: scope.branchIds },
        deletedAt: null,
        status: 'APPROVED',
        kind: q.side === 'SUPPLIER' ? 'PURCHASE' : 'SALES',
        partyType: q.side,
        ...(dateWhere(range) ? { documentDate: dateWhere(range) } : {}),
      },
      select: { id: true, partyId: true, isReturn: true, documentDate: true, vatBreakdown: true, withheldVat: true, party: { select: { name: true, taxId: true, taxOffice: true } } },
      orderBy: [{ documentDate: 'asc' }],
      take: VAT_SCAN + 1,
    });
    const invoices = found.slice(0, VAT_SCAN);
    const add = (list: VatBucket[], b: VatBucket, sign: number) => {
      const cur = list.find((x) => x.rate === b.rate);
      if (cur) {
        cur.base += sign * b.base;
        cur.vat += sign * b.vat;
      } else list.push({ rate: b.rate, base: sign * b.base, vat: sign * b.vat });
    };
    const parties = new Map<string, { partyId: string; partyName: string; taxId: string | null; taxOffice: string | null; invoiceCount: number; returnCount: number; withheld: number; byRate: VatBucket[] }>();
    const months = new Map<string, VatBucket[]>();
    const monthWithheld = new Map<string, number>();
    const byRate: VatBucket[] = [];
    for (const inv of invoices) {
      const sign = inv.isReturn ? -1 : 1;
      const id = inv.partyId ?? '';
      const p = parties.get(id) ?? { partyId: id, partyName: inv.party?.name ?? '', taxId: inv.party?.taxId ?? null, taxOffice: inv.party?.taxOffice ?? null, invoiceCount: 0, returnCount: 0, withheld: 0, byRate: [] };
      if (inv.isReturn) p.returnCount += 1;
      else p.invoiceCount += 1;
      const month = dayOf(inv.documentDate).slice(0, 7);
      const m = months.get(month) ?? [];
      p.withheld += sign * inv.withheldVat;
      monthWithheld.set(month, (monthWithheld.get(month) ?? 0) + sign * inv.withheldVat);
      for (const b of readBreakdown(inv.vatBreakdown)) {
        add(p.byRate, b, sign);
        add(m, b, sign);
        add(byRate, b, sign);
      }
      parties.set(id, p);
      months.set(month, m);
    }
    const sum = (list: VatBucket[]) => ({ base: list.reduce((a, b) => a + b.base, 0), vat: list.reduce((a, b) => a + b.vat, 0) });
    const withTotals = (list: VatBucket[]) => {
      const s = sum(list);
      return { byRate: [...list].sort((a, b) => b.rate - a.rate), base: s.base, vat: s.vat, total: s.base + s.vat };
    };
    const rows = [...parties.values()].map((p) => ({ ...p, ...withTotals(p.byRate) })).sort((a, b) => b.vat - a.vat || a.partyName.localeCompare(b.partyName, 'tr'));
    return {
      side: q.side,
      sideLabel: labelText(q.side === 'SUPPLIER' ? 'Tedarikçi KDV raporu (indirilecek KDV)' : 'Müşteri KDV raporu (hesaplanan KDV)'),
      from: range.from,
      to: range.to,
      rates: [...byRate].map((b) => b.rate).sort((a, b) => b - a),
      rows,
      byMonth: [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, list]) => ({ month, withheld: monthWithheld.get(month) ?? 0, ...withTotals(list) })),
      totals: { invoiceCount: rows.reduce((a, r) => a + r.invoiceCount, 0), returnCount: rows.reduce((a, r) => a + r.returnCount, 0), withheld: rows.reduce((a, r) => a + r.withheld, 0), ...withTotals(byRate) },
      truncated: found.length > VAT_SCAN,
    };
  }

  /** KDV raporu: cari ve oran bazında matrah ve KDV; iadeler düşülür. Yalnızca onaylı faturalar. */
  vat(access: Access, q: VatReportQueryDto) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, (tx) => this.vatData(tx, access, q));
  }

  async vatExport(access: Access, q: VatReportQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, ['FINANCE_VIEW']);
    const r = await this.db.run(access, (tx) => this.vatData(tx, access, q));
    type Row = (typeof r.rows)[number];
    const of = (list: VatBucket[], rate: number) => list.find((b) => b.rate === rate) ?? { rate, base: 0, vat: 0 };
    const rateColumns = r.rates.flatMap((rate) => [
      { header: `Matrah %${rate} (TL)`, value: (row: Row) => tl(of(row.byRate, rate).base), width: 16 },
      { header: `KDV %${rate} (TL)`, value: (row: Row) => tl(of(row.byRate, rate).vat), width: 14 },
    ]);
    return tableFile<Row>(
      q.format,
      `${q.side === 'SUPPLIER' ? 'tedarikci' : 'musteri'}-kdv-raporu${r.from ? `-${r.from}` : ''}${r.to ? `_${r.to}` : ''}`,
      t(lang, 'KDV raporu'),
      [
        { header: t(lang, 'Cari'), value: (row) => row.partyName, width: 32 },
        { header: t(lang, 'Vergi dairesi'), value: (row) => row.taxOffice, width: 18 },
        { header: t(lang, 'Vergi no'), value: (row) => row.taxId, width: 14 },
        { header: t(lang, 'Fatura'), value: (row) => row.invoiceCount, width: 10 },
        { header: t(lang, 'İade'), value: (row) => row.returnCount, width: 8 },
        ...rateColumns,
        { header: t(lang, 'Toplam matrah (TL)'), value: (row) => tl(row.base), width: 18 },
        { header: t(lang, 'Toplam KDV (TL)'), value: (row) => tl(row.vat), width: 16 },
        { header: t(lang, 'KDV dahil (TL)'), value: (row) => tl(row.total), width: 16 },
        { header: t(lang, 'Tevkifat (TL)'), value: (row) => tl(row.withheld), width: 14 },
      ],
      r.rows,
      { side: q.side, from: r.from, to: r.to, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: r.rows.length },
      [
        t(lang, t(lang, 'Toplam')),
        '',
        '',
        r.totals.invoiceCount,
        r.totals.returnCount,
        ...r.rates.flatMap((rate) => [tl(of(r.totals.byRate, rate).base), tl(of(r.totals.byRate, rate).vat)]),
        tl(r.totals.base),
        tl(r.totals.vat),
        tl(r.totals.total),
      ],
    );
  }
}
