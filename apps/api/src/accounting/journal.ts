/**
 * Yevmiye üretimi: onaylı faturalar, ödeme/tahsilatlar, giderler, kapanmış
 * dönemlerin maliyet kapanışı ve yıl sonu amortismanı → muhasebe fişleri.
 *
 * Hesap kodu sırası (kalem için): kalem etiketi → belge etiketi → stok kalemi
 * (stok hesabı) → gider kategorisi → varsayılan sistem hesabı. Eşlemesi olmayan
 * ve varsayılana düşen kaynaklar uyarı olarak döner; dosya yine dengelidir.
 */
import type { Tx } from '../db/prisma.service';
import { feeInvoiceIds, franchiseJournalEntries } from '../franchise-office/franchise-journal';
import {
  AccountRef,
  balanceEntry,
  depreciationSchedule,
  DepreciationMethod,
  JournalEntry,
  JournalLine,
  MapLookup,
  mapKey,
  PAYMENT_METHOD_SYSTEM,
  periodLabel,
  systemAccount,
} from './accounting';

import { ticketJournal, TICKET_JOURNAL_LIMIT } from './ticket-journal';

const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
export const JOURNAL_INVOICE_LIMIT = 5000;
const CHUNK = 1000;

export async function loadMaps(tx: Tx, businessId: string): Promise<MapLookup> {
  const rows = await tx.accountingAccountMap.findMany({ where: { businessId }, select: { sourceType: true, sourceKey: true, accountCode: true, accountName: true } });
  return new Map(rows.map((r) => [`${r.sourceType}:${r.sourceKey}`, { code: r.accountCode, name: r.accountName }]));
}

/** Maliyet kapanışı fişi (dönem sonu tarihli). */
export function costCloseEntry(maps: MapLookup, p: { period: string; end: string; cogs: number; waste: number; countDiff: number; adjustment: number }): Omit<JournalEntry, 'no'> {
  const inv = systemAccount(maps, 'INVENTORY');
  const lines: JournalLine[] = [
    { account: systemAccount(maps, 'COGS'), debit: p.cogs, credit: 0, text: 'Satılan malın maliyeti' },
    { account: inv, debit: 0, credit: p.cogs, text: 'Satılan malın maliyeti' },
    { account: systemAccount(maps, 'WASTE'), debit: p.waste, credit: 0, text: 'Zayi ve fire' },
    { account: inv, debit: 0, credit: p.waste, text: 'Zayi ve fire' },
  ];
  const diff = p.countDiff + p.adjustment;
  // Sayım fazlası stoğu artırır (gelir yönü), eksiği gider yazılır.
  lines.push({ account: inv, debit: diff, credit: 0, text: 'Sayım ve düzeltme farkı' }, { account: systemAccount(maps, 'INVENTORY_DIFF'), debit: 0, credit: diff, text: 'Sayım ve düzeltme farkı' });
  return {
    date: p.end,
    source: 'COST_CLOSE',
    documentNo: `MK-${p.period}`,
    description: `${periodLabel(p.period)} maliyet kapanışı`,
    branchName: '',
    partyName: null,
    partyTaxId: null,
    lines: balanceEntry(lines, systemAccount(maps, 'ROUNDING')),
  };
}

export interface JournalResult {
  entries: JournalEntry[];
  warnings: string[];
  truncated: boolean;
  counts: Record<string, number>;
  /** Belgelerin, fişler yazılırken okunan onay zamanı. */
  approvedAt: ReadonlyMap<string, Date | null>;
}

export async function buildJournal(
  tx: Tx,
  businessId: string,
  from: string,
  to: string,
  opts: { maps?: MapLookup; skipCostClose?: boolean; ticketSales?: boolean; documentIds?: readonly string[] } = {},
): Promise<JournalResult> {
  const maps = opts.maps ?? (await loadMaps(tx, businessId));
  const rounding = systemAccount(maps, 'ROUNDING');
  /** Belirli belgeler istendiyse yalnız onların fişi üretilir: gider, adisyon, kapanış ve amortisman fişi eklenmez. */
  const docsOnly = !!opts.documentIds;
  const range = { gte: dbDay(from), lte: dbDay(to) };
  const out: Omit<JournalEntry, 'no'>[] = [];
  const defaulted = { tags: new Set<string>(), categories: new Set<string>() };

  const invoices = await tx.ledgerInvoice.findMany({
    where: { businessId, status: 'APPROVED', documentDate: range, ...(opts.documentIds ? { id: { in: [...opts.documentIds] } } : {}), kind: { in: ['SALES', 'PURCHASE', 'PAYMENT', 'COLLECTION'] } },
    select: {
      id: true,
      decidedAt: true,
      kind: true,
      isReturn: true,
      documentNo: true,
      documentDate: true,
      description: true,
      paymentMethod: true,
      expenseCategoryId: true,
      shipping: true,
      shippingVat: true,
      shippingVatRate: true,
      grandTotal: true,
      withheldVat: true,
      settlementDiscount: true,
      branch: { select: { name: true } },
      counterBranch: { select: { name: true } },
      party: { select: { name: true, taxId: true } },
      lines: { select: { id: true, productName: true, base: true, otv: true, vat: true, vatRate: true, withheld: true, stockProductId: true }, orderBy: { sortOrder: 'asc' } },
    },
    orderBy: [{ documentDate: 'asc' }, { createdAt: 'asc' }],
    take: JOURNAL_INVOICE_LIMIT + 1,
  });
  const truncated = invoices.length > JOURNAL_INVOICE_LIMIT;
  const docs = invoices.slice(0, JOURNAL_INVOICE_LIMIT);
  // k-merkez: ücret faturası belgelerinin cari hesabı merkez–şube hesabıdır.
  const feeDocs = await feeInvoiceIds(tx, docs.map((d) => d.id));

  // Etiketler: belge, kalem ve gider sahipleri.
  const expenses = docsOnly ? [] : await tx.expense.findMany({
    where: { businessId, deletedAt: null, source: { not: 'INVOICE' }, businessDate: range },
    select: { id: true, businessDate: true, description: true, amount: true, paymentMethod: true, categoryId: true, category: { select: { name: true } }, branch: { select: { name: true } }, supplier: { select: { name: true, taxId: true } }, supplierName: true },
    orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
    take: JOURNAL_INVOICE_LIMIT,
  });
  const ownerIds = [...docs.map((d) => d.id), ...docs.flatMap((d) => d.lines.map((l) => l.id)), ...expenses.map((e) => e.id)];
  const tagOf = new Map<string, { id: string; name: string }[]>();
  for (let i = 0; i < ownerIds.length; i += CHUNK) {
    const links = await tx.ledgerTagLink.findMany({ where: { ownerId: { in: ownerIds.slice(i, i + CHUNK) } }, select: { ownerId: true, tagId: true } });
    if (!links.length) continue;
    const tags = await tx.ledgerTag.findMany({ where: { id: { in: [...new Set(links.map((l) => l.tagId))] } }, select: { id: true, name: true } });
    const nameOf = new Map(tags.map((t) => [t.id, t.name]));
    for (const l of links) tagOf.set(l.ownerId, [...(tagOf.get(l.ownerId) ?? []), { id: l.tagId, name: nameOf.get(l.tagId) ?? '' }]);
  }
  const categories = await tx.expenseCategory.findMany({ where: { businessId }, select: { id: true, name: true } });
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  /** Etiket eşlemesi (ilk eşlenen etiket); eşlenmemiş etiketler uyarıya düşer. */
  const tagAccount = (ownerId: string): AccountRef | null => {
    const tags = tagOf.get(ownerId) ?? [];
    for (const t of tags) {
      const m = maps.get(mapKey('TAG', t.id));
      if (m) return { code: m.code, name: m.name ?? t.name };
    }
    for (const t of tags) defaulted.tags.add(t.name);
    return null;
  };
  const categoryAccount = (id: string | null): AccountRef | null => {
    if (!id) return null;
    const m = maps.get(mapKey('EXPENSE_CATEGORY', id));
    if (m) return { code: m.code, name: m.name ?? categoryName.get(id) ?? '' };
    defaulted.categories.add(categoryName.get(id) ?? '');
    return null;
  };
  const vatAccount = (side: 'IN' | 'OUT', rate: number): AccountRef => {
    const m = maps.get(mapKey(side === 'IN' ? 'VAT_IN' : 'VAT_OUT', String(rate)));
    if (m) return { code: m.code, name: m.name ?? `KDV %${rate}` };
    const sys = systemAccount(maps, side === 'IN' ? 'VAT_INPUT' : 'VAT_OUTPUT');
    return { code: sys.code, name: `${sys.name} %${rate}` };
  };
  const methodAccount = (method: string | null): AccountRef => {
    const key = method ?? 'OTHER';
    const m = maps.get(mapKey('PAYMENT_METHOD', key));
    return m ? { code: m.code, name: m.name ?? key } : systemAccount(maps, PAYMENT_METHOD_SYSTEM[key] ?? 'BANK');
  };

  for (const d of docs) {
    const date = dayOf(d.documentDate);
    const partyName = d.party?.name ?? d.counterBranch?.name ?? null;
    const head = { documentId: d.id, date, documentNo: d.documentNo, branchName: d.branch.name, partyName, partyTaxId: d.party?.taxId ?? null };
    const lines: JournalLine[] = [];
    if (d.kind === 'PURCHASE' || d.kind === 'SALES') {
      const buy = d.kind === 'PURCHASE';
      const docTag = tagAccount(d.id);
      for (const l of d.lines) {
        const amount = l.base + l.otv;
        const account = buy
          ? (tagAccount(l.id) ?? docTag ?? (l.stockProductId ? systemAccount(maps, 'INVENTORY') : null) ?? categoryAccount(d.expenseCategoryId) ?? systemAccount(maps, 'EXPENSE_DEFAULT'))
          : (tagAccount(l.id) ?? docTag ?? systemAccount(maps, 'SALES_REVENUE'));
        lines.push(buy ? { account, debit: amount, credit: 0, text: l.productName } : { account, debit: 0, credit: amount, text: l.productName });
        // Satışta alıcıda kalan KDV'yi alıcı beyan eder; alışta KDV'nin tamamı indirilir, tevkifatı aşağıda ayrı borçtur.
        const vat = buy ? l.vat : l.vat - l.withheld;
        if (vat) {
          const va = vatAccount(buy ? 'IN' : 'OUT', l.vatRate);
          lines.push(buy ? { account: va, debit: vat, credit: 0, text: `KDV %${l.vatRate}` } : { account: va, debit: 0, credit: vat, text: `KDV %${l.vatRate}` });
        }
      }
      if (d.shipping) {
        const account = buy ? (docTag ?? categoryAccount(d.expenseCategoryId) ?? systemAccount(maps, 'EXPENSE_DEFAULT')) : (docTag ?? systemAccount(maps, 'SALES_REVENUE'));
        lines.push(buy ? { account, debit: d.shipping, credit: 0, text: 'Nakliye' } : { account, debit: 0, credit: d.shipping, text: 'Nakliye' });
      }
      if (d.shippingVat) {
        const va = vatAccount(buy ? 'IN' : 'OUT', d.shippingVatRate);
        lines.push(buy ? { account: va, debit: d.shippingVat, credit: 0, text: `KDV %${d.shippingVatRate}` } : { account: va, debit: 0, credit: d.shippingVat, text: `KDV %${d.shippingVatRate}` });
      }
      if (buy && d.withheldVat) lines.push({ account: systemAccount(maps, 'VAT_WITHHELD'), debit: 0, credit: d.withheldVat, text: 'Sorumlu sıfatıyla KDV' });
      const party = feeDocs.has(d.id) ? systemAccount(maps, buy ? 'FRANCHISE_PAYABLE' : 'FRANCHISE_RECEIVABLE') : systemAccount(maps, buy ? 'PAYABLE' : 'RECEIVABLE');
      lines.push(buy ? { account: party, debit: 0, credit: d.grandTotal, text: partyName ?? 'Cari' } : { account: party, debit: d.grandTotal, credit: 0, text: partyName ?? 'Cari' });
      // İade belgesi ters kayıttır.
      const signed = d.isReturn ? lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) : lines;
      out.push({
        ...head,
        source: d.kind,
        description: `${d.isReturn ? 'İade ' : ''}${buy ? 'alış' : 'satış'} faturası ${d.documentNo}${partyName ? ` · ${partyName}` : ''}`,
        lines: balanceEntry(signed, rounding),
      });
    } else {
      const pay = d.kind === 'PAYMENT';
      const party = systemAccount(maps, pay ? 'PAYABLE' : 'RECEIVABLE');
      const method = methodAccount(d.paymentMethod);
      // u-muhasebe B16: iskonto cariyi kapatır ama kasadan geçmez; ayrı hesapta görünür.
      const disc = Math.max(0, d.settlementDiscount ?? 0);
      const closes = d.grandTotal + disc;
      lines.push(
        pay ? { account: party, debit: closes, credit: 0, text: partyName ?? 'Cari' } : { account: method, debit: d.grandTotal, credit: 0, text: d.description ?? 'Tahsilat' },
        pay ? { account: method, debit: 0, credit: d.grandTotal, text: d.description ?? 'Ödeme' } : { account: party, debit: 0, credit: closes, text: partyName ?? 'Cari' },
      );
      if (disc) {
        lines.push(pay
          ? { account: systemAccount(maps, 'PURCHASE_DISCOUNT'), debit: 0, credit: disc, text: 'Ödeme iskontosu' }
          : { account: systemAccount(maps, 'SALES_DISCOUNT'), debit: disc, credit: 0, text: 'Tahsilat iskontosu' });
      }
      out.push({ ...head, source: d.kind, description: `${pay ? 'Tedarikçi ödemesi' : 'Müşteri tahsilatı'} ${d.documentNo}${partyName ? ` · ${partyName}` : ''}`, lines: balanceEntry(lines, rounding) });
    }
  }

  // u-muhasebe B2: istenirse her kapanmış adisyon ayrı satış fişi.
  let ticketsTruncated = false;
  if (opts.ticketSales && !docsOnly) {
    const t = await ticketJournal(tx, businessId, from, to, maps, (rate) => vatAccount('OUT', rate));
    out.push(...t.entries);
    ticketsTruncated = t.truncated;
  }

  for (const e of expenses) {
    const account = tagAccount(e.id) ?? categoryAccount(e.categoryId) ?? systemAccount(maps, 'EXPENSE_DEFAULT');
    const text = e.description ?? e.category.name;
    out.push({
      date: dayOf(e.businessDate),
      source: 'EXPENSE',
      documentNo: `GDR-${e.id.slice(0, 8).toUpperCase()}`,
      description: `Gider · ${e.category.name}`,
      branchName: e.branch.name,
      partyName: e.supplier?.name ?? e.supplierName ?? null,
      partyTaxId: e.supplier?.taxId ?? null,
      lines: balanceEntry([{ account, debit: e.amount, credit: 0, text }, { account: methodAccount(e.paymentMethod), debit: 0, credit: e.amount, text }], rounding),
    });
  }

  // k-merkez: merkez–şube cari hareketleri (şube kırılımlı).
  if (!docsOnly) out.push(...(await franchiseJournalEntries(tx, businessId, from, to, maps)));

  if (!opts.skipCostClose && !docsOnly) {
    const closes = await tx.accountingPeriod.findMany({
      where: { businessId, status: 'CLOSED', periodEnd: range },
      select: { period: true, periodEnd: true, cogsValue: true, wasteValue: true, countDiffValue: true, adjustmentValue: true },
    });
    for (const c of closes) out.push(costCloseEntry(maps, { period: c.period, end: dayOf(c.periodEnd), cogs: c.cogsValue, waste: c.wasteValue, countDiff: c.countDiffValue, adjustment: c.adjustmentValue }));
  }

  // Yıl sonu amortismanı: aralıkta kalan her 31 Aralık için.
  const fromYear = Number(from.slice(0, 4));
  const toYear = Number(to.slice(0, 4));
  for (let y = fromYear; y <= toYear && !docsOnly; y++) {
    const yearEnd = `${y}-12-31`;
    if (yearEnd < from || yearEnd > to) continue;
    const assets = await tx.fixedAsset.findMany({
      where: { businessId, acquisitionDate: { lte: dbDay(yearEnd) }, OR: [{ disposedAt: null }, { disposedAt: { gte: dbDay(`${y}-01-01`) } }] },
      select: { code: true, name: true, cost: true, salvageValue: true, usefulLifeYears: true, method: true, acquisitionDate: true, accountCode: true },
      orderBy: { code: 'asc' },
    });
    const lines: JournalLine[] = [];
    for (const a of assets) {
      const row = depreciationSchedule({ ...a, method: a.method as DepreciationMethod, acquisitionYear: a.acquisitionDate.getUTCFullYear() }).find((r) => r.year === y);
      if (!row?.depreciation) continue;
      const text = `${a.code} ${a.name}`;
      lines.push({ account: systemAccount(maps, 'DEPRECIATION_EXPENSE'), debit: row.depreciation, credit: 0, text }, { account: systemAccount(maps, 'ACCUMULATED_DEPRECIATION'), debit: 0, credit: row.depreciation, text });
    }
    if (lines.length) out.push({ date: yearEnd, source: 'DEPRECIATION', documentNo: `AMR-${y}`, description: `${y} yılı amortismanı`, branchName: '', partyName: null, partyTaxId: null, lines: balanceEntry(lines, rounding) });
  }

  const order = ['PURCHASE', 'SALES', 'TICKET', 'EXPENSE', 'PAYMENT', 'COLLECTION', 'FRANCHISE', 'COST_CLOSE', 'DEPRECIATION'];
  out.sort((a, b) => a.date.localeCompare(b.date) || order.indexOf(a.source) - order.indexOf(b.source));
  const entries = out.map((e, i) => ({ ...e, no: i + 1 }));
  const warnings: string[] = [];
  if (defaulted.tags.size) warnings.push(`Hesap kodu verilmemiş etiketler varsayılan hesaba yazıldı: ${[...defaulted.tags].sort().join(', ')}.`);
  if (defaulted.categories.size) warnings.push(`Hesap kodu verilmemiş gider kategorileri varsayılan gider hesabına yazıldı: ${[...defaulted.categories].sort().join(', ')}.`);
  if (ticketsTruncated) warnings.push(`Aralıkta ${TICKET_JOURNAL_LIMIT} adisyondan fazlası var; yalnız ilk ${TICKET_JOURNAL_LIMIT} adisyon alındı. Aralığı daraltın.`);
  if (truncated) warnings.push(`Aralıkta ${JOURNAL_INVOICE_LIMIT} belgeden fazlası var; yalnız ilk ${JOURNAL_INVOICE_LIMIT} belge alındı. Aralığı daraltın.`);
  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.source] = (counts[e.source] ?? 0) + 1;
  return { entries, warnings, truncated, counts, approvedAt: new Map(docs.map((d) => [d.id, d.decidedAt])) };
}

