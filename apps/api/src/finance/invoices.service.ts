import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { assertPeriodOpen } from '../accounting/period-lock';
import { changedAfterExport, EXPORTED_KINDS, exportState, keepExportMark } from '../accounting/invoice-exports';
import { audit } from '../audit/audit';
import { ID_FILTER_LIMIT, inChunks, ROW_CHUNK } from '../db/id-list';
import { changeRows, type ChangeRow } from '../audit/changes';
import { keepVatCodes, lineChanges } from './invoice-changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { dayIn } from '../workforce/dates';
import { documentsOf } from './expenses.service';
import { PAYMENT_METHOD_LABEL, PaymentMethodKey } from './finance';
import { actorName, businessToday, coveredBranch, dbDate, FinBranch, mustDay, requireAny } from './finance-common';
import { AppliedEffect, EffectInvoice, InvoiceEffects } from './invoice-effects';
import { assertNoReturns, eDocumentOf, InvoiceReturns, linkedReturnEdit, returnLocked, returnRef, returnsOf } from './invoice-return-links';
import { ReturnState } from './invoice-returns';
import { learnLineMatches } from './line-matches.service';
import { assertVatOpen, priceDeviations } from './controls/controls.service';
import {
  balanceEffect,
  closingTotal,
  computeInvoice,
  vatCodesError,
  daysBetween,
  DUE_SOON_DAYS,
  DUE_STATE_LABEL,
  dueState,
  hasLines,
  INVOICE_KIND_LABEL,
  INVOICE_STATUS_LABEL,
  InvoiceKind,
  InvoiceStatus,
  isMoneyDoc,
  LineInput,
  MAX_DOC_AMOUNT,
  PARTY_TYPE_LABEL,
  PARTY_TYPES_OF,
  PartyType,
  readBreakdown,
  settlementDiscountError,
  settles,
  sideOf,
  tagFits,
} from './ledger';
import { agreementWarnings } from '../purchasing/supplier-prices';
import { keepLinks, readLinks } from '../purchasing/order-line-links';
import { ordersOfInvoice } from '../purchasing/unbacked-receipts';
import { askOpenOrders, openOrdersForInvoice } from '../purchasing/open-orders';
import { lockRows } from '../stock/stock-locks';
import { buildInvoicePdf, invoicePdfFilename } from './invoice-pdf';
import {
  clean,
  dateWhere,
  dayOf,
  LEDGER_READERS,
  LedgerFile,
  ledgerScope,
  openRange,
  invoicesWithTag,
  ownersWithTag,
  PaidAmount,
  paidAmounts,
  plusDays,
  returnedAmounts,
  setTags,
  tableFile,
  tagsOf,
  tl,
} from './ledger-common';
import {
  AllocationDto,
  AllocationsDto,
  CreateInvoiceDto,
  InvoiceLineDto,
  InvoiceListQueryDto,
  MoveBranchDto,
  OpenInvoicesQueryDto,
  ReasonDto,
  SummaryQueryDto,
  UpdateInvoiceDto,
} from './ledger.dto';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { invoiceKindL } from './finance-i18n';
import { escapeLike, trContains } from '../db/tr-search';
import { labelText, replyText } from '../i18n/label-text';

/** 50. aşama: depo transferinden oluşan belge yalnızca transferden yönetilir. */
const TRANSFER_LOCKED = tmsg('Bu belge depo transferinden oluştu; değiştirmek için transferi iptal edin.');
const FEE_LOCKED = tmsg('Bu belge merkez ofis ücret faturasından oluştu; iptal etmek için ücret faturasını iptal edin.');

/** 50. aşama: kalemin stok kartı işletmeye ait olmalı; birim kartın birimiyle aynı aileden olmalı. */
async function validStockLinks(tx: Tx, businessId: string, lines: InvoiceLineDto[]) {
  const linked = lines.filter((l) => l.stockProductId);
  if (!linked.length) return;
  const ids = [...new Set(linked.map((l) => l.stockProductId as string))];
  const cards = await tx.stockProduct.findMany({ where: { id: { in: ids }, businessId }, select: { id: true, name: true, unit: { select: { family: true } } } });
  const cardOf = new Map(cards.map((c) => [c.id, c]));
  const unitIds = [...new Set(linked.map((l) => l.stockUnitId).filter((u): u is string => !!u))];
  const units = unitIds.length ? await tx.stockUnit.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true, family: true } }) : [];
  const unitOf = new Map(units.map((u) => [u.id, u]));
  for (const l of linked) {
    const card = cardOf.get(l.stockProductId as string);
    if (!card) throw new BadRequestException(tmsg('{product}: stok kartı bu işletmeye ait değil.', { product: l.productName }));
    if (l.stockUnitId) {
      const unit = unitOf.get(l.stockUnitId);
      if (!unit) throw new BadRequestException(tmsg('{product}: stok birimi bulunamadı.', { product: l.productName }));
      if (unit.family !== card.unit.family) throw new BadRequestException(tmsg('{product}: {unit} birimi {card} kartının birimine çevrilemez.', { product: l.productName, unit: unit.name, card: card.name }));
    }
  }
}

/** Mal, belgenin şubesindeki bir depoya girer; başka şubenin deposu stoğu yanlış şubeye yazar. */
async function validStockWarehouse(tx: Tx, branch: { id: string; businessId: string }, warehouseId: string | null): Promise<string | null> {
  if (!warehouseId) return null;
  const w = await tx.stockWarehouse.findUnique({ where: { id: warehouseId }, select: { businessId: true, branchId: true, archivedAt: true } });
  if (!w || w.businessId !== branch.businessId) throw new BadRequestException('Depo bu işletmeye ait değil.');
  if (w.branchId !== branch.id) throw new BadRequestException('Depo belgenin şubesine ait değil. Belgenin şubesindeki bir depoyu seçin.');
  if (w.archivedAt) throw new BadRequestException('Arşivlenmiş depo seçilemez.');
  return warehouseId;
}

const INVOICE_INCLUDE = {
  branch: { select: { name: true } },
  party: { select: { id: true, name: true, archivedAt: true, isSupplier: true, isCustomer: true, paymentTermDays: true } },
  counterBranch: { select: { id: true, name: true } },
  accountingExport: { select: { approvedAt: true, exportedAt: true, exportedByName: true, layout: true, batchId: true } },
  returnOf: { select: { id: true, documentNo: true, documentDate: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.LedgerInvoiceInclude;

export type InvoiceRow = Prisma.LedgerInvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;
type LineRow = Prisma.LedgerInvoiceLineGetPayload<object>;

const LIST_LIMIT = 1000;
const DUE_SCAN_LIMIT = 5000;
const EXPORT_LIMIT = 20_000;
const EDITABLE: InvoiceStatus[] = ['DRAFT', 'PENDING', 'REJECTED'];
const money = (kurus: number) => `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const invoiceLink = (id: string) => `/panel/finans/faturalar?belge=${id}`;
const partyNameOf = (i: { party: { name: string } | null; counterBranch: { name: string } | null }) => i.party?.name ?? i.counterBranch?.name ?? null;
/** Belge başlığının işlem kaydında eski ve yeni değeri tutulan öteki alanları. */
const headerAudit = (r: { isReturn: boolean; description: string | null; paymentMethod: string | null; discount: number; shipping: number; rounding: number }) =>
  ({ isReturn: r.isReturn, description: r.description, paymentMethod: r.paymentMethod, invoiceDiscount: r.discount, shipping: r.shipping, rounding: r.rounding });

const lineInput = (l: LineRow): LineInput => ({
  quantity: Number(l.quantity),
  unitPrice: Number(l.unitPrice),
  vatRate: l.vatRate,
  vatIncluded: l.vatIncluded,
  discount: l.discount,
  otv: l.otv,
  withholdingRate: l.withholdingRate,
});

interface ListExtras {
  paid: Map<string, PaidAmount>;
  returns: Map<string, InvoiceReturns>;
  allocated: Map<string, number>;
  tags: Awaited<ReturnType<typeof tagsOf>>;
  docCounts: Map<string, number>;
}

/** Faturalar, irsaliyeler, ödemeler ve tahsilatlar. Tutarlar kuruştur. */
@Injectable()
export class InvoicesService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly effects: InvoiceEffects,
    private readonly notifications: NotificationsService,
  ) {}

  // -------------------------------------------------------------------------
  // Görünüm
  // -------------------------------------------------------------------------

  private can(access: Access, i: { branchId: string; businessId: string; status: string; kind: string; isReturn: boolean; partyType: string; returnOfId: string | null; stockTransferId?: string | null; franchiseFeeBillId?: string | null }, returnState: ReturnState) {
    const ref = { id: i.branchId, businessId: i.businessId };
    const creator = access.coversBranch('INVOICE_CREATE', ref);
    const approver = access.coversBranch('INVOICE_APPROVE', ref);
    const deleter = access.coversBranch('INVOICE_DELETE', ref);
    const editable = EDITABLE.includes(i.status as InvoiceStatus);
    return {
      edit: creator && editable,
      submit: creator && (i.status === 'DRAFT' || i.status === 'REJECTED'),
      approve: approver && (i.status === 'DRAFT' || i.status === 'PENDING'),
      reject: approver && i.status === 'PENDING',
      unapprove: approver && i.status === 'APPROVED' && !i.franchiseFeeBillId,
      cancel: approver && i.status === 'APPROVED' && !i.franchiseFeeBillId,
      delete: deleter && editable,
      allocate: isMoneyDoc(i.kind as InvoiceKind) && ((i.status === 'APPROVED' && approver) || (editable && creator)),
      /** cari2: onaysız belgeyi başka şubeye taşıma (hedef şubede de yazma yetkisi serviste denetlenir). */
      moveBranch: creator && editable && !i.stockTransferId && !i.returnOfId,
      /** Onaylı faturadan iade açma (kalanı varsa). */
      return: creator && i.status === 'APPROVED' && (i.kind === 'PURCHASE' || i.kind === 'SALES') && !i.isReturn && i.partyType !== 'BRANCH' && !i.stockTransferId && !i.franchiseFeeBillId && returnState !== 'FULL',
    };
  }

  private view(i: InvoiceRow, x: ListExtras, access: Access, today: string) {
    const kind = i.kind as InvoiceKind;
    const status = i.status as InvoiceStatus;
    const settled = status === 'APPROVED' && (kind === 'PURCHASE' || kind === 'SALES') && !i.isReturn && i.partyType !== 'BRANCH';
    const paid = settled ? (x.paid.get(i.id)?.paid ?? 0) : 0;
    const returned = settled ? (x.paid.get(i.id)?.returned ?? 0) : 0;
    const returnState = x.returns.get(i.id)?.remaining.state ?? 'NONE';
    const open = settled ? Math.max(0, i.grandTotal - paid - returned) : null;
    const dueDate = i.dueDate ? dayOf(i.dueDate) : null;
    const due = i.partyType === 'BRANCH' ? 'NONE' : dueState({ kind, status, isReturn: i.isReturn, open: open ?? 0, dueDate }, today);
    const allocated = isMoneyDoc(kind) ? (x.allocated.get(i.id) ?? 0) : null;
    return {
      id: i.id,
      businessId: i.businessId,
      branchId: i.branchId,
      branchName: i.branch.name,
      kind,
      kindLabel: `${labelText(INVOICE_KIND_LABEL[kind])}${i.isReturn ? ` (${labelText('iade')})` : ''}`,
      status,
      statusLabel: labelText(INVOICE_STATUS_LABEL[status]),
      isReturn: i.isReturn,
      partyType: i.partyType as PartyType,
      partyTypeLabel: labelText(PARTY_TYPE_LABEL[i.partyType as PartyType]),
      partyId: i.partyId,
      counterBranchId: i.counterBranchId,
      partyName: partyNameOf(i),
      documentNo: i.documentNo,
      documentDate: dayOf(i.documentDate),
      dueDate,
      description: i.description,
      paymentMethod: i.paymentMethod,
      paymentMethodLabel: i.paymentMethod ? labelText(PAYMENT_METHOD_LABEL[i.paymentMethod as PaymentMethodKey]) : null,
      subtotal: i.subtotal,
      vatTotal: i.vatTotal,
      /** Alıcının vergi dairesine yatıracağı KDV; grandTotal bu düşülmüş, ödenecek tutardır. */
      withheldVat: i.withheldVat,
      grandTotal: i.grandTotal,
      /** cari2: ödeme / tahsilatta iskonto ve carinin hesabından kapanan tutar (tutar + iskonto). */
      settlementDiscount: i.settlementDiscount,
      closingTotal: closingTotal({ kind, grandTotal: i.grandTotal, settlementDiscount: i.settlementDiscount }),
      /** Onaylı faturada kapanan ve açık kalan tutar; diğerlerinde null. */
      paid: settled ? paid : null,
      /** Bağlı onaylı iadeler: faturanın ödenmeyecek kısmı. */
      returned: settled ? returned : null,
      /** İadesi olan fatura listede işaretlenir: onaylanmamış iade de sayılır. */
      returnState,
      /** İade belgesinde: ORIGINAL asıl faturadan açıldı, LINKED sonradan bağlandı, UNLINKED asıl faturası belli değil. */
      returnLink: i.isReturn && i.partyType !== 'BRANCH' ? (i.returnOfId ? i.returnSource : 'UNLINKED') : null,
      returnOf: i.returnOf && { id: i.returnOf.id, documentNo: i.returnOf.documentNo, documentDate: dayOf(i.returnOf.documentDate) },
      open,
      /** Onaylanmamış ödemelerin bu faturaya ayırdığı tutar. */
      pendingPayments: settled ? (x.paid.get(i.id)?.pending ?? 0) : 0,
      /** Ödeme ve tahsilatta faturalara eşlenen ve boşta kalan tutar. */
      allocated,
      unallocated: allocated === null ? null : Math.max(0, closingTotal({ kind, grandTotal: i.grandTotal, settlementDiscount: i.settlementDiscount }) - allocated),
      dueState: due,
      dueStateLabel: labelText(DUE_STATE_LABEL[due]),
      daysLeft: dueDate && (due === 'OVERDUE' || due === 'DUE_SOON' || due === 'OPEN') ? daysBetween(today, dueDate) : null,
      lineCount: i._count.lines,
      documentCount: x.docCounts.get(i.id) ?? 0,
      tags: x.tags.get(i.id) ?? [],
      /** Muhasebeye geçme durumu; irsaliyede null. */
      accounting: (EXPORTED_KINDS as readonly string[]).includes(kind)
        ? { state: exportState(i, i.accountingExport), exportedAt: i.accountingExport?.exportedAt ?? null, exportedByName: i.accountingExport?.exportedByName ?? null, layout: i.accountingExport?.layout ?? null, batchId: i.accountingExport?.batchId ?? null }
        : null,
      createdByName: i.createdByName,
      createdAt: i.createdAt,
      submittedByName: i.submittedByName,
      submittedAt: i.submittedAt,
      decidedByName: i.decidedByName,
      decidedAt: i.decidedAt,
      decisionReason: i.decisionReason,
      can: this.can(access, i, returnState),
    };
  }

  private async extras(tx: Tx, rows: InvoiceRow[]): Promise<ListExtras> {
    const ids = rows.map((r) => r.id);
    const invoiceIds = rows.filter((r) => r.status === 'APPROVED' && (r.kind === 'PURCHASE' || r.kind === 'SALES')).map((r) => r.id);
    const moneyIds = rows.filter((r) => isMoneyDoc(r.kind as InvoiceKind)).map((r) => r.id);
    const [paid, returns, allocated, tags, docs] = await Promise.all([
      paidAmounts(tx, invoiceIds),
      returnsOf(tx, rows.filter((r) => r.status === 'APPROVED' && (r.kind === 'PURCHASE' || r.kind === 'SALES') && !r.isReturn)),
      moneyIds.length ? tx.ledgerAllocation.groupBy({ by: ['paymentId'], where: { paymentId: { in: moneyIds } }, _sum: { amount: true } }) : [],
      tagsOf(tx, 'INVOICE', ids),
      ids.length ? tx.financeDocument.groupBy({ by: ['ownerId'], where: { ownerType: 'INVOICE', ownerId: { in: ids } }, _count: { _all: true } }) : [],
    ]);
    return {
      paid,
      returns,
      allocated: new Map(allocated.map((a) => [a.paymentId, a._sum.amount ?? 0])),
      tags,
      docCounts: new Map(docs.map((d) => [d.ownerId, d._count._all])),
    };
  }

  // -------------------------------------------------------------------------
  // Liste
  // -------------------------------------------------------------------------

  private async where(tx: Tx, branchIds: string[], q: InvoiceListQueryDto): Promise<{ where: Prisma.LedgerInvoiceWhereInput; keep: ((id: string) => boolean) | null }> {
    const range = openRange(q.from, q.to);
    const term = q.q?.trim();
    const tagged = q.tagId ? await invoicesWithTag(tx, q.tagId) : null;
    const changed = q.accounting && q.accounting !== 'NONE' ? await changedAfterExport(tx, branchIds) : [];
    const long = changed.length > ID_FILTER_LIMIT ? new Set(changed) : null;
    const longTag = tagged && tagged.length > ID_FILTER_LIMIT ? new Set(tagged) : null;
    const accounting: Prisma.LedgerInvoiceWhereInput[] =
      q.accounting === 'NONE' ? [{ status: 'APPROVED', kind: { in: [...EXPORTED_KINDS] }, accountingExport: null }] : long ? [{ accountingExport: { isNot: null } }] : q.accounting === 'EXPORTED' ? [{ accountingExport: { isNot: null }, id: { notIn: changed } }] : q.accounting === 'CHANGED' ? [{ id: { in: changed } }] : [];
    const where: Prisma.LedgerInvoiceWhereInput = {
      branchId: { in: branchIds },
      deletedAt: null,
      ...(dateWhere(range) ? { documentDate: dateWhere(range) } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.status === 'UNAPPROVED' ? { status: { in: ['DRAFT', 'PENDING', 'REJECTED'] } } : q.status ? { status: q.status } : {}),
      ...(q.partyId ? { partyId: q.partyId } : {}),
      ...(tagged && !longTag ? { id: { in: tagged } } : {}),
      ...(accounting.length ? { AND: accounting } : {}),
      ...(term
        ? {
            OR: [
              trContains('documentNo', term),
              trContains('description', term),
              { party: trContains('name', term) },
              { counterBranch: trContains('name', term) },
              { lines: { some: trContains('productName', term) } },
            ],
          }
        : {}),
    };
    const keep = (id: string) => (!long || long.has(id) === (q.accounting === 'CHANGED')) && (!longTag || longTag.has(id));
    return { where, keep: long || longTag ? keep : null };
  }

  /**
   * Koşula uyan ilk `take` belge. Kimlik listesi koşula sığmayacak kadar uzunsa (`keep`) aday belgeler
   * yalnız kimlikleriyle sırayla okunup burada süzülür, sonra yalnız dönecek olanlar açılır.
   * Bağlı kayıtlar belge başına iki değerle sorulduğu için belgeler parça parça açılır.
   */
  private async matching(tx: Tx, where: Prisma.LedgerInvoiceWhereInput, keep: ((id: string) => boolean) | null, orderBy: Prisma.LedgerInvoiceOrderByWithRelationInput[], take: number): Promise<InvoiceRow[]> {
    if (!keep && take <= ROW_CHUNK) return tx.ledgerInvoice.findMany({ where, include: INVOICE_INCLUDE, orderBy, take });
    const found = await tx.ledgerInvoice.findMany({ where, select: { id: true }, orderBy, ...(keep ? {} : { take }) });
    const ids = (keep ? found.filter((r) => keep(r.id)) : found).slice(0, take).map((r) => r.id);
    return inChunks(ids, (part) => tx.ledgerInvoice.findMany({ where: { id: { in: part } }, include: INVOICE_INCLUDE, orderBy }), ROW_CHUNK);
  }

  /** Koşula uyan belgelerin türe göre sayısı ve tutarları. */
  private async kindTotals(tx: Tx, where: Prisma.LedgerInvoiceWhereInput, keep: ((id: string) => boolean) | null) {
    if (!keep) {
      const groups = await tx.ledgerInvoice.groupBy({ by: ['kind'], where, _count: { _all: true }, _sum: { grandTotal: true, vatTotal: true } });
      return groups.map((g) => ({ kind: g.kind as InvoiceKind, count: g._count._all, amount: g._sum.grandTotal ?? 0, vat: g._sum.vatTotal ?? 0 }));
    }
    const sums = new Map<InvoiceKind, { kind: InvoiceKind; count: number; amount: number; vat: number }>();
    for (const r of await tx.ledgerInvoice.findMany({ where, select: { id: true, kind: true, grandTotal: true, vatTotal: true } })) {
      if (!keep(r.id)) continue;
      const kind = r.kind as InvoiceKind;
      const s = sums.get(kind) ?? { kind, count: 0, amount: 0, vat: 0 };
      sums.set(kind, { kind, count: s.count + 1, amount: s.amount + r.grandTotal, vat: s.vat + r.vatTotal });
    }
    return [...sums.values()];
  }

  private orderBy(q: InvoiceListQueryDto): Prisma.LedgerInvoiceOrderByWithRelationInput[] {
    const dir = q.dir ?? 'desc';
    if (q.sort === 'amount') return [{ grandTotal: dir }, { createdAt: 'desc' }];
    if (q.sort === 'due') return [{ dueDate: { sort: dir, nulls: 'last' } }, { createdAt: 'desc' }];
    return [{ documentDate: dir }, { createdAt: dir }];
  }

  private async rows(tx: Tx, access: Access, q: InvoiceListQueryDto, limit: number) {
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId, branchId: q.branchId });
    const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
    const { where, keep } = await this.where(tx, scope.branchIds, q);
    let found: InvoiceRow[];
    let truncated = false;
    if (q.due) {
      // Vade süzgeci açık tutara bakar: açık tutar eşlemelerden hesaplandığı için aday satırlar okunup bellekte süzülür.
      const candidates = await this.matching(
        tx,
        {
          ...where,
          status: 'APPROVED',
          kind: q.kind && (q.kind === 'PURCHASE' || q.kind === 'SALES') ? q.kind : { in: ['PURCHASE', 'SALES'] },
          isReturn: false,
          partyType: { not: 'BRANCH' },
          ...(q.due === 'OVERDUE' ? { dueDate: { lt: dbDate(today) } } : {}),
          ...(q.due === 'SOON' ? { dueDate: { gte: dbDate(today), lte: dbDate(plusDays(today, DUE_SOON_DAYS)) } } : {}),
        },
        keep,
        q.sort ? this.orderBy(q) : [{ dueDate: { sort: 'asc', nulls: 'last' } }, { documentDate: 'asc' }],
        DUE_SCAN_LIMIT,
      );
      const paid = await paidAmounts(tx, candidates.map((c) => c.id));
      const matching = candidates.filter((c) => {
        const open = c.grandTotal - (paid.get(c.id)?.closed ?? 0);
        return q.due === 'PAID' ? open <= 0 : open > 0;
      });
      truncated = candidates.length >= DUE_SCAN_LIMIT || matching.length > limit;
      found = matching.slice(0, limit);
    } else {
      const page = await this.matching(tx, where, keep, this.orderBy(q), limit + 1);
      truncated = page.length > limit;
      found = page.slice(0, limit);
    }
    const x = await this.extras(tx, found);
    return { scope, today, where, keep, found, truncated, items: found.map((r) => this.view(r, x, access, today)) };
  }

  /** Belge listesi: tür, durum, cari, etiket, vade ve metin süzgeçleri; tür bazında toplamlar. */
  list(access: Access, q: InvoiceListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { scope, today, where, keep, items, truncated } = await this.rows(tx, access, q, LIST_LIMIT);
      const byKind = q.due
        ? [...new Set(items.map((i) => i.kind))].map((kind) => {
            const of = items.filter((i) => i.kind === kind);
            return { kind, label: labelText(INVOICE_KIND_LABEL[kind]), count: of.length, amount: of.reduce((a, i) => a + i.grandTotal, 0), vat: of.reduce((a, i) => a + i.vatTotal, 0) };
          })
        : (await this.kindTotals(tx, where, keep)).map((k) => ({ ...k, label: labelText(INVOICE_KIND_LABEL[k.kind]) }));
      return {
        today,
        items,
        truncated,
        totals: {
          count: byKind.reduce((a, k) => a + k.count, 0),
          open: items.reduce((a, i) => a + (i.open ?? 0), 0),
          byKind,
        },
        /** `accounting` süzgeci ve belgelerdeki `accounting` alanı var. */
        accountingExport: true,
        canCreate: scope.branches.some((b) => !b.archived && access.coversBranch('INVOICE_CREATE', b)),
        canApprove: scope.branches.some((b) => access.coversBranch('INVOICE_APPROVE', b)),
      };
    });
  }

  async export(access: Access, q: InvoiceListQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const { items } = await this.db.run(access, (tx) => this.rows(tx, access, q, EXPORT_LIMIT), { timeoutMs: 30_000 });
    type Row = (typeof items)[number];
    return tableFile<Row>(
      q.format,
      `faturalar${q.from ? `-${q.from}` : ''}${q.to ? `_${q.to}` : ''}`,
      t(lang, 'Faturalar'),
      [
        { header: t(lang, 'Tarih'), value: (r) => r.documentDate, width: 12 },
        { header: t(lang, 'Tür'), value: (r) => r.kindLabel, width: 18 },
        { header: t(lang, 'Belge no'), value: (r) => r.documentNo, width: 18 },
        { header: t(lang, 'Cari'), value: (r) => r.partyName, width: 30 },
        { header: t(lang, 'Şube'), value: (r) => r.branchName, width: 18 },
        { header: t(lang, 'Durum'), value: (r) => r.statusLabel, width: 16 },
        { header: t(lang, 'Vade'), value: (r) => r.dueDate, width: 12 },
        { header: t(lang, 'KDV hariç (TL)'), value: (r) => tl(r.grandTotal - r.vatTotal + r.withheldVat), width: 16 },
        { header: t(lang, 'KDV (TL)'), value: (r) => tl(r.vatTotal), width: 14 },
        { header: t(lang, 'Tevkifat (TL)'), value: (r) => tl(r.withheldVat), width: 14 },
        { header: t(lang, 'Toplam (TL)'), value: (r) => tl(r.grandTotal), width: 16 },
        { header: t(lang, 'Kapanan (TL)'), value: (r) => (r.paid === null ? null : tl(r.paid + (r.returned ?? 0))), width: 16 },
        { header: t(lang, 'Açık (TL)'), value: (r) => (r.open === null ? null : tl(r.open)), width: 16 },
        { header: t(lang, 'Etiketler'), value: (r) => r.tags.map((t) => t.name).join(', '), width: 22 },
        { header: t(lang, 'Açıklama'), value: (r) => r.description, width: 30 },
        { header: t(lang, 'Giren'), value: (r) => r.createdByName, width: 20 },
      ],
      items,
      { from: q.from ?? null, to: q.to ?? null, kind: q.kind ?? null, status: q.status ?? null, partyId: q.partyId ?? null, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: items.length },
    );
  }

  /**
   * Özet: onay bekleyen belge sayısı (menü rozeti), duruma göre sayılar,
   * toplam borç ve alacak, vadesi geçen ve yaklaşan faturalar.
   */
  summary(access: Access, q: SummaryQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, q);
      const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
      const base = { branchId: { in: scope.branchIds }, deletedAt: null };
      const approverBranches = scope.branches.filter((b) => access.coversBranch('INVOICE_APPROVE', b)).map((b) => b.id);
      const [byStatus, sums, dueRows, awaiting] = await Promise.all([
        tx.ledgerInvoice.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
        tx.ledgerInvoice.groupBy({ by: ['kind', 'isReturn'], where: { ...base, status: 'APPROVED', partyType: { not: 'BRANCH' } }, _sum: { grandTotal: true, settlementDiscount: true } }),
        tx.ledgerInvoice.findMany({
          where: {
            ...base,
            status: 'APPROVED',
            kind: { in: ['PURCHASE', 'SALES'] },
            isReturn: false,
            partyType: { not: 'BRANCH' },
            dueDate: { lte: dbDate(plusDays(today, DUE_SOON_DAYS)) },
          },
          select: { id: true, kind: true, branchId: true, grandTotal: true, dueDate: true },
          take: DUE_SCAN_LIMIT,
        }),
        approverBranches.length ? tx.ledgerInvoice.groupBy({ by: ['branchId'], where: { branchId: { in: approverBranches }, deletedAt: null, status: 'PENDING' }, _count: { _all: true } }) : [],
      ]);
      let payable = 0;
      let receivable = 0;
      for (const s of sums) {
        const kind = s.kind as InvoiceKind;
        const effect = balanceEffect({ kind, isReturn: s.isReturn, grandTotal: s._sum.grandTotal ?? 0, settlementDiscount: s._sum.settlementDiscount ?? 0 });
        if (sideOf(kind) === 'PAYABLE') payable += effect;
        else if (sideOf(kind) === 'RECEIVABLE') receivable += effect;
      }
      const paid = await paidAmounts(tx, dueRows.map((d) => d.id));
      const bucket = () => ({ count: 0, amount: 0 });
      const due = { overduePayable: bucket(), overdueReceivable: bucket(), soonPayable: bucket(), soonReceivable: bucket() };
      const overdueBranchIds = new Set<string>();
      for (const d of dueRows) {
        const open = d.grandTotal - (paid.get(d.id)?.closed ?? 0);
        if (open <= 0 || !d.dueDate) continue;
        const overdue = dayOf(d.dueDate) < today;
        const key = d.kind === 'PURCHASE' ? (overdue ? 'overduePayable' : 'soonPayable') : overdue ? 'overdueReceivable' : 'soonReceivable';
        if (overdue) overdueBranchIds.add(d.branchId);
        due[key].count += 1;
        due[key].amount += open;
      }
      const countOf = (s: InvoiceStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
      return {
        today,
        dueSoonDays: DUE_SOON_DAYS,
        /** Onaylayabileceğiniz şubelerde onay bekleyen belge sayısı. */
        awaitingApproval: awaiting.reduce((sum, a) => sum + a._count._all, 0),
        /** Bu belgelerin şubeleri: ana sayfa uyarıyı şube şube sayar. */
        awaitingBranchIds: awaiting.map((a) => a.branchId),
        overdueBranchIds: [...overdueBranchIds],
        counts: { draft: countOf('DRAFT'), pending: countOf('PENDING'), approved: countOf('APPROVED'), rejected: countOf('REJECTED'), cancelled: countOf('CANCELLED') },
        /** Tedarikçilere toplam borç ve müşterilerden toplam alacak (yalnızca onaylı belgeler). */
        payable,
        receivable,
        ...due,
      };
    });
  }

  /** Bir carinin açık faturaları: ödeme / tahsilat formunda eşleme için. */
  open(access: Access, q: OpenInvoicesQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const party = await tx.ledgerParty.findUnique({ where: { id: q.partyId }, select: { id: true, businessId: true } });
      if (!party) throw new NotFoundException('Cari kart bulunamadı.');
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: party.businessId });
      const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
      const targets = await this.openTargets(tx, { partyId: q.partyId, kind: q.kind, branchIds: scope.branchIds, exceptPaymentId: q.paymentId });
      return {
        items: targets.map((t) => ({
          id: t.id,
          documentNo: t.documentNo,
          documentDate: dayOf(t.documentDate),
          dueDate: t.dueDate ? dayOf(t.dueDate) : null,
          branchName: t.branch.name,
          grandTotal: t.grandTotal,
          paid: t.paid,
          returned: t.returned,
          open: t.open,
          overdue: !!t.dueDate && dayOf(t.dueDate) < today,
        })),
        total: targets.reduce((a, t) => a + t.open, 0),
      };
    });
  }

  /** Carinin ödeme türüne uyan, açık tutarı kalan onaylı faturaları (en eski vade önce). */
  private async openTargets(tx: Tx, o: { partyId: string; kind: InvoiceKind; branchIds: string[]; exceptPaymentId?: string; ids?: string[] }) {
    const settledKind = settles(o.kind);
    if (!settledKind) return [];
    const rows = await tx.ledgerInvoice.findMany({
      where: {
        partyId: o.partyId,
        branchId: { in: o.branchIds },
        kind: settledKind,
        status: 'APPROVED',
        isReturn: false,
        deletedAt: null,
        ...(o.ids ? { id: { in: o.ids } } : {}),
      },
      select: { id: true, documentNo: true, documentDate: true, dueDate: true, grandTotal: true, branch: { select: { name: true } } },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { documentDate: 'asc' }, { createdAt: 'asc' }],
      take: 2000,
    });
    if (!rows.length) return [];
    const used = await tx.ledgerAllocation.groupBy({
      by: ['invoiceId'],
      where: {
        invoiceId: { in: rows.map((r) => r.id) },
        payment: { status: 'APPROVED', deletedAt: null },
        ...(o.exceptPaymentId ? { paymentId: { not: o.exceptPaymentId } } : {}),
      },
      _sum: { amount: true },
    });
    const usedOf = new Map(used.map((u) => [u.invoiceId, u._sum.amount ?? 0]));
    const returned = await returnedAmounts(tx, rows.map((r) => r.id));
    return rows
      .map((r) => ({ ...r, paid: usedOf.get(r.id) ?? 0, returned: returned.get(r.id) ?? 0 }))
      .map((r) => ({ ...r, open: Math.max(0, r.grandTotal - r.paid - r.returned) }))
      .filter((r) => o.ids || r.open > 0);
  }

  // -------------------------------------------------------------------------
  // Ayrıntı
  // -------------------------------------------------------------------------

  /** `lock`: durumu değiştiren işlemler belgeyi kilitleyip okur; aynı belgeye gelen ikinci istek güncel durumu görür. */
  async load(tx: Tx, id: string, lock = false) {
    if (lock) await lockRows(tx, 'ledger_invoices', [id]);
    const row = await tx.ledgerInvoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
    if (!row || row.deletedAt) throw new NotFoundException('Belge bulunamadı.');
    return row;
  }

  async detailOf(tx: Tx, access: Access, row: InvoiceRow, applied?: AppliedEffect[]) {
    const branch = await coveredBranch(tx, access, row.branchId, LEDGER_READERS);
    const today = businessToday(branch, this.now());
    const kind = row.kind as InvoiceKind;
    const [x, lines, docs, expense, asPayment, asInvoice, category] = await Promise.all([
      this.extras(tx, [row]),
      tx.ledgerInvoiceLine.findMany({ where: { invoiceId: row.id }, include: { vatGroup: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } }),
      documentsOf(tx, 'INVOICE', [row.id]),
      tx.expense.findUnique({ where: { invoiceId: row.id }, select: { id: true, amount: true, deletedAt: true, category: { select: { name: true } } } }),
      isMoneyDoc(kind)
        ? tx.ledgerAllocation.findMany({
            where: { paymentId: row.id },
            include: { invoice: { select: { id: true, documentNo: true, documentDate: true, dueDate: true, grandTotal: true, status: true } } },
            orderBy: { createdAt: 'asc' },
          })
        : [],
      !isMoneyDoc(kind)
        ? tx.ledgerAllocation.findMany({
            where: { invoiceId: row.id, payment: { deletedAt: null, status: { not: 'CANCELLED' } } },
            include: { payment: { select: { id: true, kind: true, documentNo: true, documentDate: true, status: true, grandTotal: true } } },
            orderBy: { createdAt: 'asc' },
          })
        : [],
      row.expenseCategoryId ? tx.expenseCategory.findUnique({ where: { id: row.expenseCategoryId }, select: { id: true, name: true } }) : null,
    ]);
    const lineTags = await tagsOf(tx, 'INVOICE_LINE', lines.map((l) => l.id));
    const view = this.view(row, x, access, today);
    const linked = x.returns.get(row.id);
    return {
      ...view,
      ...(await eDocumentOf(tx, row)),
      /** Asıl faturadan açılan ya da ona bağlanan iadeler ve kalan iade edilebilir tutar. */
      returnSummary: linked
        ? { state: linked.remaining.state, returnedTotal: linked.remaining.returnedTotal, pendingTotal: linked.remaining.pendingTotal, remainingTotal: linked.remaining.remainingTotal, returns: linked.returns.map(returnRef) }
        : null,
      /** Onaylanınca stoğa girecek malın bekleyen siparişi varsa önceden söylenir. */
      openOrderWarning: EDITABLE.includes(row.status as InvoiceStatus) ? await openOrdersForInvoice(tx, access, { ...row, lines }) : null,
      lineDiscountTotal: row.lineDiscountTotal,
      discount: row.discount,
      otvTotal: row.otvTotal,
      shipping: row.shipping,
      shippingVatRate: row.shippingVatRate,
      shippingVat: row.shippingVat,
      rounding: row.rounding,
      vatBreakdown: readBreakdown(row.vatBreakdown),
      expenseCategoryId: row.expenseCategoryId,
      expenseCategoryName: category?.name ?? null,
      partyArchived: !!row.party?.archivedAt,
      partyPaymentTermDays: row.party?.paymentTermDays ?? null,
      updatedByName: row.updatedByName,
      updatedAt: row.updatedAt,
      lines: lines.map((l) => ({
        id: l.id,
        productName: l.productName,
        quantity: Number(l.quantity),
        unit: l.unit,
        unitPrice: Number(l.unitPrice),
        vatIncluded: l.vatIncluded,
        vatRate: l.vatRate,
        vatGroupId: l.vatGroupId,
        vatGroupName: l.vatGroup?.name ?? null,
        gross: l.gross,
        discount: l.discount,
        net: l.net,
        discountShare: l.discountShare,
        otv: l.otv,
        base: l.base,
        vat: l.vat,
        total: l.total,
        withholdingCode: l.withholdingCode,
        withholdingRate: l.withholdingRate,
        withheld: l.withheld,
        exemptionCode: l.exemptionCode,
        tags: lineTags.get(l.id) ?? [],
        stockProductId: l.stockProductId,
        stockUnitId: l.stockUnitId,
        returnOfLineId: l.returnOfLineId,
      })),
      /** Belge gününde tedarikçiyle anlaşılan fiyattan pahalı kalemler (stok kartına bağlı satırlarda). */
      agreementWarnings: row.status !== 'CANCELLED' && access.moduleEnabled('STOCK') ? await agreementWarnings(tx, row, lines) : [],
      stockWarehouseId: row.stockWarehouseId,
      stockTransferId: row.stockTransferId,
      stockEntryId: (await tx.stockEntry.findFirst({ where: { invoiceId: row.id }, orderBy: { createdAt: 'desc' }, select: { id: true } }))?.id ?? null,
      documents: docs.get(row.id) ?? [],
      /** Ödeme / tahsilatın kapattığı faturalar. */
      allocations: asPayment.map((a) => ({
        invoiceId: a.invoiceId,
        documentNo: a.invoice.documentNo,
        documentDate: dayOf(a.invoice.documentDate),
        dueDate: a.invoice.dueDate ? dayOf(a.invoice.dueDate) : null,
        grandTotal: a.invoice.grandTotal,
        amount: a.amount,
      })),
      /** Bu faturayı kapatan ödeme / tahsilatlar. */
      payments: asInvoice.map((a) => ({
        paymentId: a.paymentId,
        kindLabel: labelText(INVOICE_KIND_LABEL[a.payment.kind as InvoiceKind]),
        documentNo: a.payment.documentNo,
        documentDate: dayOf(a.payment.documentDate),
        status: a.payment.status,
        statusLabel: labelText(INVOICE_STATUS_LABEL[a.payment.status as InvoiceStatus]),
        counted: a.payment.status === 'APPROVED',
        amount: a.amount,
      })),
      /** Onaydan doğan gider kaydı (varsa). */
      expense: expense && !expense.deletedAt ? { id: expense.id, amount: expense.amount, categoryName: expense.category.name } : null,
      /** Onayın etkileri: onaylıysa olanlar, değilse onaylanınca olacaklar. */
      effects: this.effects.describe({ ...row, kind, partyType: row.partyType as PartyType, partyName: partyNameOf(row) }).map((e) => replyText(e)),
      /** cari2: iskonto gideri için seçilen kategori yoksa hazır "İskonto" kategorisi kullanılır. */
      settlementDiscountCategoryName: kind === 'COLLECTION' && row.settlementDiscount > 0 ? (category?.name ?? 'İskonto') : null,
      effectsApplied: row.status === 'APPROVED',
      ...(applied ? { applied: applied.map((e) => ({ ...e, text: replyText(e.text) })) } : {}),
    };
  }

  detail(access: Access, id: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => this.detailOf(tx, access, await this.load(tx, id)));
  }

  // -------------------------------------------------------------------------
  // Kaydetme
  // -------------------------------------------------------------------------

  async validTags(tx: Tx, businessId: string, kind: InvoiceKind, ids: string[], already: Set<string> = new Set()) {
    const fresh = [...new Set(ids)].filter((id) => !already.has(id));
    if (!fresh.length) return;
    const tags = await tx.ledgerTag.findMany({ where: { id: { in: fresh }, businessId } });
    if (tags.length !== fresh.length) throw new BadRequestException('Etiket bu işletmeye ait değil.');
    const archived = tags.find((t) => t.archivedAt);
    if (archived) throw new BadRequestException(tmsg('"{tag}" etiketi arşivde; kullanmak için geri alın.', { tag: archived.name }));
    const wrong = tags.find((t) => !tagFits(t.direction, kind));
    if (wrong) throw new BadRequestException(tmsg('"{tag}" etiketi bu belge türünde kullanılamaz (yönü uymuyor).', { tag: wrong.name }));
  }

  /** Kalemleri baştan yazar (etiketleriyle). */
  private async writeLines(tx: Tx, accountId: string, businessId: string, invoiceId: string, kind: InvoiceKind, lines: InvoiceLineDto[], calc: ReturnType<typeof computeInvoice>) {
    const old = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId }, select: { id: true } });
    if (old.length) {
      await tx.ledgerTagLink.deleteMany({ where: { ownerType: 'INVOICE_LINE', ownerId: { in: old.map((o) => o.id) } } });
      await tx.ledgerInvoiceLine.deleteMany({ where: { invoiceId } });
    }
    if (!lines.length) return;
    const groupIds = [...new Set(lines.map((l) => l.vatGroupId).filter((v): v is string => !!v))];
    if (groupIds.length) {
      const groups = await tx.vatGroup.findMany({ where: { id: { in: groupIds }, businessId }, select: { id: true } });
      if (groups.length !== groupIds.length) throw new BadRequestException('KDV grubu bu işletmeye ait değil.');
    }
    await this.validTags(tx, businessId, kind, lines.flatMap((l) => l.tagIds ?? []));
    await validStockLinks(tx, businessId, lines);
    const created = await tx.ledgerInvoiceLine.createManyAndReturn({
      data: lines.map((l, i) => ({
        accountId,
        invoiceId,
        sortOrder: i,
        productName: clean(l.productName) as string,
        quantity: l.quantity,
        unit: clean(l.unit) as string,
        unitPrice: l.unitPrice,
        vatIncluded: !!l.vatIncluded,
        vatRate: l.vatRate,
        vatGroupId: l.vatGroupId ?? null,
        stockProductId: l.stockProductId ?? null,
        stockUnitId: l.stockProductId ? (l.stockUnitId ?? null) : null,
        withholdingCode: l.withholdingCode ?? null,
        withholdingRate: l.withholdingRate ?? null,
        exemptionCode: l.exemptionCode ?? null,
        ...calc.lines[i],
      })),
      select: { id: true, sortOrder: true },
    });
    const links = created.flatMap((c) => [...new Set(lines[c.sortOrder].tagIds ?? [])].map((tagId) => ({ accountId, tagId, ownerType: 'INVOICE_LINE' as const, ownerId: c.id })));
    if (links.length) await tx.ledgerTagLink.createMany({ data: links, skipDuplicates: true });
  }

  /** Aynı cariye aynı numarayla ikinci belge girilmesin. */
  async assertNoDuplicate(tx: Tx, o: { businessId: string; kind: InvoiceKind; documentNo: string; partyId: string | null; counterBranchId: string | null; exceptId?: string }) {
    // Aynı numara aynı anda iki kez yazılmasın: ikinci istek birincinin bitmesini bekler ve onu görür.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'belge-no', ${o.businessId}, ${o.kind}, ${o.partyId ?? o.counterBranchId}, lower(${o.documentNo})), 0))`;
    const same = await tx.ledgerInvoice.findFirst({
      where: {
        businessId: o.businessId,
        kind: o.kind,
        documentNo: { equals: escapeLike(o.documentNo), mode: 'insensitive' },
        partyId: o.partyId,
        counterBranchId: o.counterBranchId,
        deletedAt: null,
        status: { not: 'CANCELLED' },
        ...(o.exceptId ? { id: { not: o.exceptId } } : {}),
      },
      select: { id: true, documentDate: true, status: true },
    });
    if (same) {
      throw new ConflictException({
        statusCode: 409,
        code: 'DOCUMENT_NO_IN_USE',
        message: tmsg('Bu cariye {documentNo} numarasıyla kayıtlı bir belge var ({date}, {status}).', { documentNo: o.documentNo, date: dayOf(same.documentDate), status: INVOICE_STATUS_LABEL[same.status as InvoiceStatus].toLocaleLowerCase('tr-TR') }),
        invoiceId: same.id,
      });
    }
  }

  /**
   * Başlık alanlarını doğrular ve belge türüne göre sadeleştirir. `current`
   * varsa (düzeltme) verilmeyen alanlar eski değerini korur.
   */
  async header(tx: Tx, branch: FinBranch, kind: InvoiceKind, dto: CreateInvoiceDto | UpdateInvoiceDto, current: InvoiceRow | null) {
    const partyType = (dto.partyType ?? current?.partyType) as PartyType;
    if (!PARTY_TYPES_OF[kind].includes(partyType)) throw new BadRequestException(tmsg('{kind} için karşı taraf "{partyType}" olamaz.', { kind: INVOICE_KIND_LABEL[kind], partyType: PARTY_TYPE_LABEL[partyType] }));
    let partyId: string | null = null;
    let counterBranchId: string | null = null;
    let partyName: string | null = null;
    if (partyType === 'BRANCH') {
      counterBranchId = dto.counterBranchId !== undefined ? dto.counterBranchId : (current?.counterBranchId ?? null);
      if (!counterBranchId) throw new BadRequestException('Karşı şubeyi seçin.');
      if (counterBranchId === branch.id) throw new BadRequestException('Karşı şube, belgenin girildiği şubeyle aynı olamaz.');
      const other = await tx.branch.findUnique({ where: { id: counterBranchId }, select: { name: true } });
      if (!other) throw new BadRequestException('Karşı şube bulunamadı.');
      partyName = other.name;
    } else {
      partyId = dto.partyId !== undefined ? dto.partyId : (current?.partyId ?? null);
      if (!partyId) throw new BadRequestException(partyType === 'SUPPLIER' ? 'Tedarikçiyi seçin.' : 'Müşteri işletmeyi seçin.');
      const party = await tx.ledgerParty.findFirst({ where: { id: partyId, businessId: branch.businessId } });
      if (!party) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
      if (partyType === 'SUPPLIER' && !party.isSupplier) throw new BadRequestException(tmsg('{name} tedarikçi olarak işaretli değil.', { name: party.name }));
      if (partyType === 'CUSTOMER' && !party.isCustomer) throw new BadRequestException(tmsg('{name} müşteri olarak işaretli değil.', { name: party.name }));
      if (party.archivedAt && partyId !== current?.partyId) throw new BadRequestException(tmsg('{name} arşivde; belge girmek için kartı geri alın.', { name: party.name }));
      partyName = party.name;
    }

    const today = businessToday(branch, this.now());
    const documentDate = dto.documentDate ? mustDay(dto.documentDate, 'Belge tarihi') : current ? dayOf(current.documentDate) : today;
    if (documentDate > today) throw new BadRequestException('İleri tarihli belge girilemez.');
    await assertPeriodOpen(tx, branch.businessId, documentDate, current ? dayOf(current.documentDate) : null);
    if (kind === 'SALES' || kind === 'PURCHASE') await assertVatOpen(tx, branch.businessId, documentDate, current ? dayOf(current.documentDate) : null);
    const invoice = kind === 'SALES' || kind === 'PURCHASE';
    let dueDate: string | null = null;
    if (invoice) {
      const raw = dto.dueDate !== undefined ? dto.dueDate : current?.dueDate ? dayOf(current.dueDate) : null;
      dueDate = raw ? mustDay(raw, 'Vade tarihi') : null;
      if (dueDate && dueDate < documentDate) throw new BadRequestException('Vade tarihi belge tarihinden önce olamaz.');
    }
    const isReturn = invoice ? (dto.isReturn ?? current?.isReturn ?? false) : false;
    const paymentMethod = isMoneyDoc(kind) ? (dto.paymentMethod !== undefined && dto.paymentMethod !== null ? dto.paymentMethod : ((current?.paymentMethod as PaymentMethodKey | null) ?? 'BANK_TRANSFER')) : null;
    if (paymentMethod === 'CASH_REGISTER') throw new BadRequestException('Kasadan yapılan ödeme kasa kapanışındaki gider satırına yazılır; burada başka bir ödeme şekli seçin.');

    let expenseCategoryId: string | null = null;
    // cari2: tahsilatta verilen iskonto da seçilen gider kategorisine yazılır (seçilmezse hazır "İskonto").
    const discountExpense = kind === 'COLLECTION' && partyType !== 'BRANCH' && (dto.settlementDiscount ?? current?.settlementDiscount ?? 0) > 0;
    if ((kind === 'PURCHASE' && partyType === 'SUPPLIER' && !isReturn) || discountExpense) {
      expenseCategoryId = dto.expenseCategoryId !== undefined ? dto.expenseCategoryId : (current?.expenseCategoryId ?? null);
      if (expenseCategoryId && expenseCategoryId !== current?.expenseCategoryId) {
        const category = await tx.expenseCategory.findFirst({ where: { id: expenseCategoryId, businessId: branch.businessId } });
        if (!category) throw new BadRequestException('Gider kategorisi bu işletmeye ait değil.');
        if (category.archivedAt) throw new BadRequestException('Arşivlenmiş kategori seçilemez.');
      }
    }

    let documentNo = dto.documentNo !== undefined ? clean(dto.documentNo) : (current?.documentNo ?? null);
    if (!documentNo) {
      if (!isMoneyDoc(kind)) throw new BadRequestException('Belge numarasını yazın.');
      // Ödeme ve tahsilatın çoğu zaman bir belge numarası yoktur: numara kendiliğinden verilir.
      documentNo = `${kind === 'PAYMENT' ? 'ODM' : 'THS'}-${documentDate.replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
    }
    const description = dto.description !== undefined ? clean(dto.description) : (current?.description ?? null);
    return { partyType, partyId, counterBranchId, partyName, documentDate, dueDate, isReturn, paymentMethod, expenseCategoryId, documentNo, description };
  }

  /** Tutarları hesaplar. Kalemli belgede kalemlerden, ödeme ve tahsilatta tutardan. */
  private totals(kind: InvoiceKind, dto: CreateInvoiceDto | UpdateInvoiceDto, current: InvoiceRow | null, lines: LineInput[] | null) {
    if (isMoneyDoc(kind)) {
      if (dto.lines?.length) throw new BadRequestException(tmsg('{kind} belgesinde kalem olmaz; yalnızca tutar yazılır.', { kind: INVOICE_KIND_LABEL[kind] }));
      const amount = dto.amount ?? current?.grandTotal;
      if (!amount) throw new BadRequestException('Tutarı yazın.');
      const settlementDiscount = dto.settlementDiscount ?? current?.settlementDiscount ?? 0;
      const error = settlementDiscountError({ amount, discount: settlementDiscount, selectedOpen: null });
      if (error) throw new BadRequestException(error);
      return {
        calc: null,
        data: { subtotal: 0, lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 0, shippingVat: 0, vatTotal: 0, rounding: 0, withheldVat: 0, grandTotal: amount, settlementDiscount, vatBreakdown: [] },
      };
    }
    if (dto.amount !== undefined) throw new BadRequestException('Bu belgenin tutarı kalemlerden hesaplanır.');
    if (dto.settlementDiscount) throw new BadRequestException('İskonto yalnızca ödeme ve tahsilatta yazılır; faturada fatura iskontosunu kullanın.');
    if (!lines?.length) throw new BadRequestException('En az bir kalem ekleyin.');
    const header = {
      discount: dto.discount ?? current?.discount ?? 0,
      shipping: dto.shipping ?? current?.shipping ?? 0,
      shippingVatRate: dto.shippingVatRate ?? current?.shippingVatRate ?? 20,
      rounding: dto.rounding ?? current?.rounding ?? 0,
    };
    const calc = computeInvoice(lines, header);
    if (header.discount > calc.subtotal) throw new BadRequestException('Fatura iskontosu kalemlerin toplamını aşamaz.');
    if (calc.lines.some((l) => l.gross > MAX_DOC_AMOUNT) || calc.grandTotal > MAX_DOC_AMOUNT) throw new BadRequestException(tmsg('Belge tutarı {amount} sınırını aşıyor.', { amount: money(MAX_DOC_AMOUNT) }));
    if (calc.grandTotal < 0) throw new BadRequestException('Belge toplamı eksi olamaz.');
    if (kind !== 'DISPATCH' && calc.grandTotal === 0) throw new BadRequestException('Belge toplamı sıfır olamaz. Fiyatsız sevkiyat için irsaliye girin.');
    return {
      calc,
      data: {
        subtotal: calc.subtotal,
        lineDiscountTotal: calc.lineDiscountTotal,
        discount: calc.discount,
        otvTotal: calc.otvTotal,
        shipping: calc.shipping,
        shippingVatRate: header.shippingVatRate,
        shippingVat: calc.shippingVat,
        vatTotal: calc.vatTotal,
        rounding: calc.rounding,
        withheldVat: calc.withheldVat,
        grandTotal: calc.grandTotal,
        settlementDiscount: 0,
        vatBreakdown: calc.vatBreakdown as unknown as Prisma.InputJsonValue,
      },
    };
  }

  private assertLines(kind: InvoiceKind, lines: InvoiceLineDto[]) {
    lines.forEach((l, i) => {
      const codes = vatCodesError(l);
      if (codes) throw new BadRequestException(codes);
      if (kind === 'DISPATCH' && (l.withholdingCode || l.exemptionCode)) throw new BadRequestException('Tevkifat ve KDV istisnası irsaliyede yazılmaz; faturada yazın.');
      if (!clean(l.productName)) throw new BadRequestException(tmsg('{n}. kalemin ürün adı boş.', { n: i + 1 }));
      if (!clean(l.unit)) throw new BadRequestException(tmsg('{n}. kalemin birimi boş.', { n: i + 1 }));
    });
  }

  /**
   * Belge kaydeder. Taslak olarak kaydedilir (ya da `submit` ile onaya
   * gönderilir); onaylanana kadar hiçbir bakiyeyi, raporu ya da gideri
   * etkilemez.
   */
  create(access: Access, dto: CreateInvoiceDto) {
    requireAny(access, ['INVOICE_CREATE']);
    const request = requestKey(access, ['invoice'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['INVOICE_CREATE'], { active: true });
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.ledgerInvoice.findUnique({ where: { id: request.id }, select: { deletedAt: true, status: true } });
        if (!old || old.deletedAt || old.status === 'CANCELLED') return requestReused();
        return { ...(await this.detailOf(tx, access, await this.load(tx, request.id))), duplicate: true };
      }
      const kind = dto.kind as InvoiceKind;
      const h = await this.header(tx, branch, kind, dto, null);
      if (hasLines(kind)) this.assertLines(kind, dto.lines ?? []);
      const t = this.totals(kind, dto, null, hasLines(kind) ? (dto.lines ?? []) : null);
      await this.assertNoDuplicate(tx, { businessId: branch.businessId, kind, documentNo: h.documentNo, partyId: h.partyId, counterBranchId: h.counterBranchId });
      await this.validTags(tx, branch.businessId, kind, dto.tagIds ?? []);
      const actor = await actorName(tx, access);
      const row = await tx.ledgerInvoice.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          kind,
          status: 'DRAFT',
          isReturn: h.isReturn,
          partyType: h.partyType,
          partyId: h.partyId,
          counterBranchId: h.counterBranchId,
          documentNo: h.documentNo,
          documentDate: dbDate(h.documentDate),
          dueDate: h.dueDate ? dbDate(h.dueDate) : null,
          description: h.description,
          paymentMethod: h.paymentMethod,
          expenseCategoryId: h.expenseCategoryId,
          stockWarehouseId: await validStockWarehouse(tx, branch, dto.stockWarehouseId ?? null),
          ...t.data,
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      if (t.calc) await this.writeLines(tx, access.accountId, branch.businessId, row.id, kind, dto.lines ?? [], t.calc);
      await setTags(tx, access.accountId, branch.businessId, 'INVOICE', row.id, dto.tagIds);
      let allocated = 0;
      if (isMoneyDoc(kind) && (dto.allocations?.length || dto.autoAllocate)) {
        allocated = await this.writeAllocations(
          tx,
          access,
          { id: row.id, kind, businessId: branch.businessId, partyId: h.partyId as string, grandTotal: t.data.grandTotal, settlementDiscount: t.data.settlementDiscount },
          dto.autoAllocate && !dto.allocations?.length ? 'AUTO' : (dto.allocations ?? []),
        );
      }
      await audit(tx, access, {
        action: 'ledger.invoice_created',
        entityType: 'INVOICE',
        entityId: row.id,
        meta: {
          kind,
          documentNo: h.documentNo,
          documentDate: h.documentDate,
          partyName: h.partyName,
          branchName: branch.name,
          grandTotal: t.data.grandTotal,
          ...(t.data.settlementDiscount ? { settlementDiscount: t.data.settlementDiscount } : {}),
          lines: dto.lines?.length ?? 0,
          allocated,
        },
        request,
      });
      if (dto.submit) await this.doSubmit(tx, access, await this.load(tx, row.id), branch, actor);
      return this.detailOf(tx, access, await this.load(tx, row.id));
    }));
  }

  /** Taslak, onay bekleyen ya da reddedilen belgeyi düzeltir. Onaylı belge düzeltilemez: önce onayı kaldırılır. */
  update(access: Access, id: string, dto: UpdateInvoiceDto) {
    requireAny(access, ['INVOICE_CREATE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_CREATE']);
      if (row.stockTransferId) throw new ConflictException(TRANSFER_LOCKED);
      const status = row.status as InvoiceStatus;
      if (status === 'APPROVED') throw new ConflictException('Onaylı belge düzeltilemez. Düzeltmek için önce onayı kaldırın.');
      if (status === 'CANCELLED') throw new ConflictException('İptal edilen belge düzeltilemez.');
      const kind = row.kind as InvoiceKind;
      if (row.returnOfId) dto = linkedReturnEdit(row, await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } }), dto);
      const h = await this.header(tx, branch, kind, dto, row);
      if (row.returnOf && h.documentDate < dayOf(row.returnOf.documentDate)) throw new BadRequestException('İade tarihi asıl faturanın tarihinden önce olamaz.');
      let inputs: LineInput[] | null = null;
      const headerChanged = dto.discount !== undefined || dto.shipping !== undefined || dto.shippingVatRate !== undefined || dto.rounding !== undefined;
      let existing: LineRow[] = [];
      if (hasLines(kind)) {
        if (dto.lines) {
          dto = { ...dto, lines: keepVatCodes(dto.lines, await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } })) };
          this.assertLines(kind, dto.lines!);
          inputs = dto.lines!;
        } else {
          existing = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } });
          inputs = existing.map(lineInput);
        }
      }
      // Bağlı iadenin tutarları asıl faturanın payıdır; yeniden hesaplanmaz.
      const t = row.returnOfId ? { calc: null, data: { grandTotal: row.grandTotal, settlementDiscount: 0 } } : this.totals(kind, dto, row, inputs);
      if (h.documentNo !== row.documentNo || h.partyId !== row.partyId || h.counterBranchId !== row.counterBranchId) {
        await this.assertNoDuplicate(tx, { businessId: row.businessId, kind, documentNo: h.documentNo, partyId: h.partyId, counterBranchId: h.counterBranchId, exceptId: id });
      }
      const orderLinks = await readLinks(tx, id);
      if (orderLinks.links.length && (h.partyId !== row.partyId || h.isReturn !== row.isReturn)) throw new ConflictException({ statusCode: 409, code: 'INVOICE_LINES_LINKED', message: 'Faturanın kalemleri siparişlere bağlı; tedarikçiyi ya da iade durumunu değiştirmek için önce bağları kaldırın.' });
      const actor = await actorName(tx, access);
      await tx.ledgerInvoice.update({
        where: { id },
        data: {
          // Reddedilen belge düzeltilince yeniden taslak olur.
          status: status === 'REJECTED' ? 'DRAFT' : status,
          ...(status === 'REJECTED' ? { decidedAt: null, decidedById: null, decidedByName: null, decisionReason: null } : {}),
          isReturn: h.isReturn,
          partyType: h.partyType,
          partyId: h.partyId,
          counterBranchId: h.counterBranchId,
          documentNo: h.documentNo,
          documentDate: dbDate(h.documentDate),
          dueDate: h.dueDate ? dbDate(h.dueDate) : null,
          description: h.description,
          paymentMethod: h.paymentMethod,
          expenseCategoryId: h.expenseCategoryId,
          ...(dto.stockWarehouseId !== undefined ? { stockWarehouseId: await validStockWarehouse(tx, branch, dto.stockWarehouseId) } : {}),
          ...t.data,
          updatedById: access.membershipId,
          updatedByName: actor,
        },
      });
      let lines: ChangeRow[] = [];
      if (t.calc && dto.lines) {
        const old = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } });
        lines = lineChanges(old, dto.lines.map((l, i) => ({ ...l, ...t.calc!.lines[i] })));
        await this.writeLines(tx, access.accountId, row.businessId, id, kind, dto.lines, t.calc);
      } else if (t.calc && headerChanged) {
        // Kalemler aynı, fatura iskontosu değişti: satırlara düşen pay ve KDV yeniden yazılır.
        for (let i = 0; i < existing.length; i++) await tx.ledgerInvoiceLine.update({ where: { id: existing[i].id }, data: t.calc.lines[i] });
      }
      if (t.calc && (dto.lines || headerChanged)) await keepLinks(tx, id, orderLinks);
      if (dto.tagIds) {
        const current = await tx.ledgerTagLink.findMany({ where: { ownerType: 'INVOICE', ownerId: id }, select: { tagId: true } });
        await this.validTags(tx, row.businessId, kind, dto.tagIds, new Set(current.map((c) => c.tagId)));
        await setTags(tx, access.accountId, row.businessId, 'INVOICE', id, dto.tagIds);
      }
      let allocated: number | undefined;
      if (isMoneyDoc(kind)) {
        const target = { id, kind, businessId: row.businessId, partyId: h.partyId as string, grandTotal: t.data.grandTotal, settlementDiscount: t.data.settlementDiscount };
        if (dto.allocations || dto.autoAllocate) {
          allocated = await this.writeAllocations(tx, access, target, dto.autoAllocate && !dto.allocations?.length ? 'AUTO' : (dto.allocations ?? []));
        } else if (h.partyId !== row.partyId) {
          await tx.ledgerAllocation.deleteMany({ where: { paymentId: id } });
          allocated = 0;
        } else {
          const sum = await tx.ledgerAllocation.aggregate({ where: { paymentId: id }, _sum: { amount: true } });
          if ((sum._sum.amount ?? 0) > t.data.grandTotal + t.data.settlementDiscount) throw new BadRequestException('Faturalarla eşlenen tutar yeni tutarı aşıyor. Eşlemeleri de güncelleyin.');
        }
      }
      await audit(tx, access, {
        action: 'ledger.invoice_updated',
        entityType: 'INVOICE',
        entityId: id,
        meta: {
          kind,
          documentNo: h.documentNo,
          branchName: branch.name,
          before: { documentNo: row.documentNo, documentDate: dayOf(row.documentDate), partyName: partyNameOf(row), grandTotal: row.grandTotal, settlementDiscount: row.settlementDiscount, status, ...headerAudit(row), dueDate: row.dueDate ? dayOf(row.dueDate) : null },
          after: { documentNo: h.documentNo, documentDate: h.documentDate, partyName: h.partyName, grandTotal: t.data.grandTotal, settlementDiscount: t.data.settlementDiscount, ...headerAudit({ ...row, ...h, ...t.data }), dueDate: h.dueDate ?? null },
          linesRewritten: !!dto.lines,
          ...changeRows(lines),
          ...(allocated !== undefined ? { allocated } : {}),
        },
      });
      const fresh = await this.load(tx, id);
      if (dto.submit && (fresh.status === 'DRAFT' || fresh.status === 'REJECTED')) await this.doSubmit(tx, access, fresh, branch, actor);
      return this.detailOf(tx, access, await this.load(tx, id));
    });
  }

  /** Onaylanmamış belgeyi siler: satır kalır (kim, ne zaman sildi), hiçbir listede görünmez. */
  remove(access: Access, id: string) {
    requireAny(access, ['INVOICE_DELETE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_DELETE']);
      if (row.stockTransferId) throw new ConflictException(TRANSFER_LOCKED);
      if (row.status === 'APPROVED') throw new ConflictException('Onaylı belge silinemez. Önce onayı kaldırın ya da belgeyi iptal edin.');
      if (row.status === 'CANCELLED') throw new ConflictException('İptal edilen belge kayıt olarak durur; silinemez.');
      const actor = await actorName(tx, access);
      const dropped = await tx.ledgerAllocation.deleteMany({ where: { OR: [{ paymentId: id }, { invoiceId: id }] } });
      const orders = await ordersOfInvoice(tx, id);
      await tx.purchaseInvoiceLineLink.deleteMany({ where: { invoiceId: id } });
      await this.effects.onDropped(tx, access, row, actor, orders);
      await tx.ledgerInvoice.update({ where: { id }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: actor } });
      await audit(tx, access, {
        action: 'ledger.invoice_deleted',
        entityType: 'INVOICE',
        entityId: id,
        meta: { kind: row.kind, documentNo: row.documentNo, documentDate: dayOf(row.documentDate), partyName: partyNameOf(row), branchName: branch.name, grandTotal: row.grandTotal, status: row.status, allocationsRemoved: dropped.count },
      });
    });
  }

  // -------------------------------------------------------------------------
  // Eşleme (ödeme / tahsilat ↔ fatura)
  // -------------------------------------------------------------------------

  /**
   * Ödemenin eşlemelerini baştan yazar. `AUTO`: en eski vadeli açık faturadan
   * başlayarak tutar bitene kadar dağıtır. Dönen değer eşlenen toplamdır.
   */
  private async writeAllocations(
    tx: Tx,
    access: Access,
    payment: { id: string; kind: InvoiceKind; businessId: string; partyId: string; grandTotal: number; settlementDiscount?: number },
    wanted: AllocationDto[] | 'AUTO',
  ): Promise<number> {
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: payment.businessId });
    // cari2: eşlemenin üst sınırı, carinin hesabından kapanan tutardır (tutar + iskonto).
    const closing = closingTotal({ kind: payment.kind, grandTotal: payment.grandTotal, settlementDiscount: payment.settlementDiscount });
    let plan: { invoiceId: string; amount: number }[] = [];
    if (wanted === 'AUTO') {
      const targets = await this.openTargets(tx, { partyId: payment.partyId, kind: payment.kind, branchIds: scope.branchIds, exceptPaymentId: payment.id });
      let left = closing;
      for (const t of targets) {
        if (left <= 0) break;
        const amount = Math.min(left, t.open);
        plan.push({ invoiceId: t.id, amount });
        left -= amount;
      }
    } else {
      const ids = wanted.map((w) => w.invoiceId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('Aynı fatura eşlemede iki kez yazılamaz.');
      const targets = await this.openTargets(tx, { partyId: payment.partyId, kind: payment.kind, branchIds: scope.branchIds, exceptPaymentId: payment.id, ids });
      const byId = new Map(targets.map((t) => [t.id, t]));
      for (const w of wanted) {
        const t = byId.get(w.invoiceId);
        if (!t) throw new BadRequestException('Eşlenen fatura bu cariye ait onaylı bir fatura olmalı.');
        if (w.amount > t.open) throw new BadRequestException(tmsg('{documentNo} numaralı faturanın açık tutarı {amount}; daha fazlası eşlenemez.', { documentNo: t.documentNo, amount: money(t.open) }));
      }
      plan = wanted.map((w) => ({ invoiceId: w.invoiceId, amount: w.amount }));
      const sum = plan.reduce((a, p) => a + p.amount, 0);
      if (sum > closing) throw new BadRequestException(tmsg('Eşlenen tutar ({sum}) belgenin kapattığı tutarı ({closing}) aşamaz.', { sum: money(sum), closing: money(closing) }));
      if (wanted.length && (payment.settlementDiscount ?? 0) > 0) {
        const selectedOpen = wanted.reduce((a, w) => a + (byId.get(w.invoiceId)?.open ?? 0), 0);
        const error = settlementDiscountError({ amount: payment.grandTotal, discount: payment.settlementDiscount ?? 0, selectedOpen });
        if (error) throw new BadRequestException(error);
      }
    }
    await tx.ledgerAllocation.deleteMany({ where: { paymentId: payment.id } });
    if (plan.length) await tx.ledgerAllocation.createMany({ data: plan.map((p) => ({ accountId: access.accountId, paymentId: payment.id, invoiceId: p.invoiceId, amount: p.amount })) });
    return plan.reduce((a, p) => a + p.amount, 0);
  }

  /** Ödeme ya da tahsilatın hangi faturaları kapattığını değiştirir. */
  setAllocations(access: Access, id: string, dto: AllocationsDto) {
    requireAny(access, ['INVOICE_CREATE', 'INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const kind = row.kind as InvoiceKind;
      if (!isMoneyDoc(kind)) throw new BadRequestException('Yalnızca ödeme ve tahsilat faturalarla eşlenir.');
      if (row.status === 'CANCELLED') throw new ConflictException('İptal edilen belge eşlenemez.');
      // Onaylı ödemenin eşlemesi açık tutarı değiştirir: onay yetkisi ister.
      await coveredBranch(tx, access, row.branchId, [row.status === 'APPROVED' ? 'INVOICE_APPROVE' : 'INVOICE_CREATE']);
      const allocated = await this.writeAllocations(
        tx,
        access,
        { id, kind, businessId: row.businessId, partyId: row.partyId as string, grandTotal: row.grandTotal, settlementDiscount: row.settlementDiscount },
        dto.allocations,
      );
      await audit(tx, access, {
        action: 'ledger.allocations_saved',
        entityType: 'INVOICE',
        entityId: id,
        meta: { kind, documentNo: row.documentNo, partyName: partyNameOf(row), grandTotal: row.grandTotal, allocated, invoices: dto.allocations.length },
      });
      return this.detailOf(tx, access, await this.load(tx, id));
    });
  }

  // -------------------------------------------------------------------------
  // Durum akışı
  // -------------------------------------------------------------------------

  private async effectInvoice(tx: Tx, row: InvoiceRow): Promise<EffectInvoice> {
    const lines = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: row.id }, orderBy: { sortOrder: 'asc' } });
    return {
      id: row.id,
      accountId: row.accountId,
      businessId: row.businessId,
      branchId: row.branchId,
      kind: row.kind as InvoiceKind,
      isReturn: row.isReturn,
      partyType: row.partyType as PartyType,
      partyId: row.partyId,
      partyName: partyNameOf(row),
      documentNo: row.documentNo,
      documentDate: row.documentDate,
      description: row.description,
      grandTotal: row.grandTotal,
      withheldVat: row.withheldVat,
      settlementDiscount: row.settlementDiscount,
      expenseCategoryId: row.expenseCategoryId,
      stockWarehouseId: row.stockWarehouseId,
      stockTransferId: row.stockTransferId,
      returnOfId: row.returnOfId,
      lines: lines.map((l) => ({
        id: l.id,
        productName: l.productName,
        quantity: Number(l.quantity),
        unit: l.unit,
        unitPrice: Number(l.unitPrice),
        base: l.base,
        vat: l.vat,
        total: l.total,
        stockProductId: l.stockProductId,
        stockUnitId: l.stockUnitId,
        returnOfLineId: l.returnOfLineId,
      })),
    };
  }

  private async notifyCreator(tx: Tx, access: Access, row: InvoiceRow, kind: string, title: (lang: Lang) => string, body: (lang: Lang) => string) {
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind,
      title,
      body,
      entityType: 'INVOICE',
      entityId: row.id,
      link: invoiceLink(row.id),
      branchId: row.branchId,
      recipients: [row.createdById, row.submittedById],
      exclude: access.membershipId,
    });
  }

  private label(row: InvoiceRow, lang: Lang = 'tr') {
    return `${lang === 'tr' ? INVOICE_KIND_LABEL[row.kind as InvoiceKind] : invoiceKindL(lang, row.kind as InvoiceKind)} ${row.documentNo}`;
  }

  async doSubmit(tx: Tx, access: Access, row: InvoiceRow, branch: FinBranch, actor: string) {
    await tx.ledgerInvoice.update({
      where: { id: row.id },
      data: { status: 'PENDING', submittedAt: this.now(), submittedById: access.membershipId, submittedByName: actor, decidedAt: null, decidedById: null, decidedByName: null, decisionReason: null },
    });
    await audit(tx, access, {
      action: 'ledger.invoice_submitted',
      entityType: 'INVOICE',
      entityId: row.id,
      meta: { kind: row.kind, documentNo: row.documentNo, partyName: partyNameOf(row), branchName: branch.name, grandTotal: row.grandTotal },
    });
    const approvers = await membersCoveringBranch(tx, access.accountId, 'INVOICE_APPROVE', branch);
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'FINANCE_INVOICE_SUBMITTED',
      title: (lang) => t(lang, 'Onay bekleyen belge: {label}', { label: this.label(row, lang) }),
      body: (lang) =>
        t(lang, '{actor}, {party} için {amount} tutarında belge gönderdi ({branch}).', { actor, party: partyNameOf(row) ?? branch.name, amount: money(row.grandTotal), branch: branch.name }),
      entityType: 'INVOICE',
      entityId: row.id,
      link: invoiceLink(row.id),
      branchId: branch.id,
      recipients: approvers,
      exclude: access.membershipId,
    });
  }

  /** Taslağı ya da reddedilen belgeyi onaya gönderir. */
  submit(access: Access, id: string) {
    requireAny(access, ['INVOICE_CREATE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_CREATE']);
      if (row.status !== 'DRAFT' && row.status !== 'REJECTED') throw new ConflictException('Yalnızca taslak ya da reddedilen belge onaya gönderilir.');
      await this.doSubmit(tx, access, row, branch, await actorName(tx, access));
      return this.detailOf(tx, access, await this.load(tx, id));
    });
  }

  /**
   * Belgeyi onaylar. Bakiyeye, raporlara ve gidere etkisi bu anda başlar:
   * yan etkilerin tamamı `InvoiceEffects.onApproved` içinde çalışır.
   */
  approve(access: Access, id: string, acknowledgePriceDeviation = false, confirmAgreementPrice?: boolean, confirmOpenOrder?: boolean) {
    requireAny(access, ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_APPROVE']);
      if (row.status !== 'DRAFT' && row.status !== 'PENDING') throw new ConflictException(row.status === 'APPROVED' ? 'Belge zaten onaylı.' : 'Bu belge onaylanamaz; önce düzeltilip yeniden gönderilmeli.');
      if (row.party?.archivedAt) throw new ConflictException(tmsg('{name} arşivde; onaylamak için kartı geri alın.', { name: row.party.name }));
      await assertPeriodOpen(tx, row.businessId, dayOf(row.documentDate));
      const kind = row.kind as InvoiceKind;
      // u-muhasebe B5 ve A8: KDV beyanname kilidi ve son alış fiyatından sapma.
      if (kind === 'SALES' || kind === 'PURCHASE') await assertVatOpen(tx, row.businessId, dayOf(row.documentDate));
      const goods = await this.effectInvoice(tx, row);
      const openOrderWarning = await openOrdersForInvoice(tx, access, goods);
      askOpenOrders(openOrderWarning, confirmOpenOrder, 'Bu malın ya da tedarikçinin teslim bekleyen onaylı siparişi var. Faturayı siparişle eşleyin ya da malı siparişten teslim alın; ayrı bir mal ise bilerek devam edin.');
      const deviations = kind === 'PURCHASE' ? await priceDeviations(tx, id) : { threshold: 0, items: [] };
      const overAgreed = kind === 'PURCHASE' && access.moduleEnabled('STOCK') ? await agreementWarnings(tx, row, await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id } })) : [];
      if (deviations.items.length && !acknowledgePriceDeviation) {
        throw new ConflictException({
          statusCode: 409,
          code: 'PRICE_DEVIATION',
          message: deviations.items.every((d) => d.threshold === deviations.threshold)
            ? tmsg('{count} kalemin fiyatı son alıştan %{threshold} ya da daha fazla sapıyor. Farkları gördüğünüzü onaylayın.', { count: deviations.items.length, threshold: deviations.threshold })
            : tmsg('{count} kalemin fiyatı, ürünün son alıştan sapma sınırını aşıyor. Farkları gördüğünüzü onaylayın.', { count: deviations.items.length }),
          deviations: deviations.items,
          agreementWarnings: overAgreed,
        });
      }
      if (overAgreed.length) {
        if (confirmAgreementPrice === false) {
          throw new ConflictException({
            statusCode: 409,
            code: 'AGREEMENT_PRICE_EXCEEDED',
            message: tmsg('{sayi} kalem tedarikçiyle anlaşılan fiyattan pahalı. Farkları gördüğünüzü onaylayın.', { sayi: overAgreed.length }),
            agreementWarnings: overAgreed,
          });
        }
        await audit(tx, access, { action: 'ledger.invoice_agreement_exceeded', entityType: 'INVOICE', entityId: id, meta: { documentNo: row.documentNo, lines: overAgreed.map((w) => ({ product: w.productName, overPct: w.overPct, overAmount: w.overAmount })) } });
      }
      if (deviations.items.length) {
        await audit(tx, access, { action: 'ledger.invoice_price_deviation_acknowledged', entityType: 'INVOICE', entityId: id, meta: { documentNo: row.documentNo, threshold: deviations.threshold, lines: deviations.items.map((d) => ({ product: d.productName, changePct: d.changePct })) } });
      }
      if (isMoneyDoc(kind)) {
        // Eşlemeler girildiğinden beri faturalar değişmiş olabilir: açık tutarı aşan eşleme onaylanmaz.
        const own = await tx.ledgerAllocation.findMany({ where: { paymentId: id } });
        if (own.length) {
          const scopeBranches = (await tx.branch.findMany({ where: { businessId: row.businessId }, select: { id: true } })).map((b) => b.id);
          const targets = await this.openTargets(tx, { partyId: row.partyId as string, kind, branchIds: scopeBranches, exceptPaymentId: id, ids: own.map((o) => o.invoiceId) });
          const byId = new Map(targets.map((t) => [t.id, t]));
          for (const a of own) {
            const t = byId.get(a.invoiceId);
            if (!t) throw new ConflictException('Eşlenen faturalardan biri artık onaylı değil. Eşlemeleri güncelleyip yeniden deneyin.');
            if (a.amount > t.open) throw new ConflictException(tmsg('{documentNo} numaralı faturanın açık tutarı {amount} oldu. Eşlemeleri güncelleyip yeniden deneyin.', { documentNo: t.documentNo, amount: money(t.open) }));
          }
        }
      }
      const actor = await actorName(tx, access);
      await tx.ledgerInvoice.update({ where: { id }, data: { status: 'APPROVED', decidedAt: this.now(), decidedById: access.membershipId, decidedByName: actor, decisionReason: null } });
      await keepExportMark(tx, id);
      const applied = await this.effects.onApproved(tx, access, goods, actor);
      // 55. aşama: stok kartına bağlanan alış satırları tedarikçiye göre eşleşme olarak öğrenilir.
      await learnLineMatches(tx, access, id, actor);
      await audit(tx, access, {
        action: 'ledger.invoice_approved',
        entityType: 'INVOICE',
        entityId: id,
        meta: {
          kind,
          documentNo: row.documentNo,
          documentDate: dayOf(row.documentDate),
          partyName: partyNameOf(row),
          branchName: branch.name,
          grandTotal: row.grandTotal,
          ...(row.settlementDiscount ? { settlementDiscount: row.settlementDiscount } : {}),
          from: row.status,
          effects: applied.map((e) => e.text),
          ...(openOrderWarning ? { openOrders: openOrderWarning.orders.map((o) => o.no), openOrdersSeen: confirmOpenOrder === true } : {}),
        },
      });
      await this.notifyCreator(tx, access, row, 'FINANCE_INVOICE_APPROVED',
        (lang) => t(lang, 'Belge onaylandı: {label}', { label: this.label(row, lang) }),
        (lang) => t(lang, '{actor}, {amount} tutarındaki belgeyi onayladı.', { actor, amount: money(row.grandTotal) }),
      );
      return { ...(await this.detailOf(tx, access, await this.load(tx, id), applied)), openOrderWarning };
    });
  }

  /** Onay bekleyen belgeyi gerekçeyle reddeder: giren kişi düzeltip yeniden gönderebilir. */
  reject(access: Access, id: string, dto: ReasonDto) {
    requireAny(access, ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_APPROVE']);
      if (row.status !== 'PENDING') throw new ConflictException('Yalnızca onay bekleyen belge reddedilir.');
      const reason = clean(dto.reason) as string;
      const actor = await actorName(tx, access);
      await tx.ledgerInvoice.update({ where: { id }, data: { status: 'REJECTED', decidedAt: this.now(), decidedById: access.membershipId, decidedByName: actor, decisionReason: reason } });
      await audit(tx, access, {
        action: 'ledger.invoice_rejected',
        entityType: 'INVOICE',
        entityId: id,
        meta: { kind: row.kind, documentNo: row.documentNo, partyName: partyNameOf(row), branchName: branch.name, grandTotal: row.grandTotal, reason },
      });
      await this.notifyCreator(tx, access, row, 'FINANCE_INVOICE_REJECTED',
        (lang) => t(lang, 'Belge reddedildi: {label}', { label: this.label(row, lang) }),
        (lang) => t(lang, '{actor} reddetti: {reason}', { actor, reason }),
      );
      return this.detailOf(tx, access, await this.load(tx, id));
    });
  }

  /**
   * Onayı geri alır. `cancel` false: belge taslağa döner ve düzeltilebilir.
   * `cancel` true: belge iptal edilir, kayıt olarak durur ama bir daha
   * açılmaz. İkisinde de onayın bütün etkileri `InvoiceEffects.onReverted`
   * ile geri alınır; faturaya eşlenmiş ödemelerin eşlemesi kalkar (ödemenin
   * kendisi durur, tutarı boşa çıkar).
   */
  private revert(access: Access, id: string, dto: ReasonDto, cancel: boolean) {
    requireAny(access, ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, row.branchId, ['INVOICE_APPROVE']);
      if (row.stockTransferId) throw new ConflictException(TRANSFER_LOCKED);
      if (row.franchiseFeeBillId) throw new ConflictException(FEE_LOCKED);
      if (row.status !== 'APPROVED') throw new ConflictException(cancel ? 'Yalnızca onaylı belge iptal edilir. Onaylanmamış belgeyi silebilirsiniz.' : 'Belge onaylı değil.');
      await assertPeriodOpen(tx, row.businessId, dayOf(row.documentDate));
      if (row.kind === 'SALES' || row.kind === 'PURCHASE') await assertVatOpen(tx, row.businessId, dayOf(row.documentDate));
      await assertNoReturns(tx, id);
      const reason = clean(dto.reason) as string;
      const actor = await actorName(tx, access);
      const kind = row.kind as InvoiceKind;
      // Fatura artık onaylı değil: ona eşlenmiş ödemelerin eşlemesi düşer. İptalde ödemenin kendi eşlemeleri de düşer.
      const dropped = await tx.ledgerAllocation.deleteMany({ where: isMoneyDoc(kind) ? (cancel ? { paymentId: id } : { id: { in: [] } }) : { invoiceId: id } });
      await tx.ledgerInvoice.update({
        where: { id },
        data: { status: cancel ? 'CANCELLED' : 'DRAFT', decidedAt: this.now(), decidedById: access.membershipId, decidedByName: actor, decisionReason: reason },
      });
      const reverted = await this.effects.onReverted(tx, access, await this.effectInvoice(tx, row), actor);
      // İptal edilen fatura siparişlerde yer tutmaz.
      if (cancel) {
        const orders = await ordersOfInvoice(tx, id);
        await tx.purchaseInvoiceLineLink.deleteMany({ where: { invoiceId: id } });
        reverted.push(...(await this.effects.onDropped(tx, access, row, actor, orders)));
      }
      await audit(tx, access, {
        action: cancel ? 'ledger.invoice_cancelled' : 'ledger.invoice_unapproved',
        entityType: 'INVOICE',
        entityId: id,
        meta: {
          kind,
          documentNo: row.documentNo,
          documentDate: dayOf(row.documentDate),
          partyName: partyNameOf(row),
          branchName: branch.name,
          grandTotal: row.grandTotal,
          reason,
          allocationsRemoved: dropped.count,
          effects: reverted.map((e) => e.text),
        },
      });
      await this.notifyCreator(
        tx,
        access,
        row,
        'FINANCE_INVOICE_REVERTED',
        (lang) => (cancel ? t(lang, 'Belge iptal edildi: {label}', { label: this.label(row, lang) }) : t(lang, 'Belgenin onayı kaldırıldı: {label}', { label: this.label(row, lang) })),
        () => `${actor}: ${reason}`,
      );
      return { ...(await this.detailOf(tx, access, await this.load(tx, id), reverted)), allocationsRemoved: dropped.count };
    });
  }

  /** Onayı kaldırır: belge taslağa döner. */
  unapprove(access: Access, id: string, dto: ReasonDto) {
    return this.revert(access, id, dto, false);
  }

  /** Onaylı belgeyi iptal eder: kayıt durur, etkisi geri alınır. */
  cancel(access: Access, id: string, dto: ReasonDto) {
    return this.revert(access, id, dto, true);
  }

  // -------------------------------------------------------------------------
  // cari2: şubeye taşıma ve belge PDF'i
  // -------------------------------------------------------------------------

  /**
   * Onaysız (taslak, onay bekleyen ya da reddedilen) belgeyi aynı işletmenin
   * başka şubesine taşır. Kullanıcı iki şubede de belge girebilmelidir.
   *
   * - Onaylı ve iptal edilen belge taşınmaz: bakiye, gider ve stok etkileri
   *   şubeye bağlıdır; önce onay kaldırılır.
   * - Depo transferinden doğan belge yalnız transferden yönetilir.
   * - Şubeler arası belgede hedef şube karşı şube olamaz.
   * - Seçili stok deposu eski şubeye aitse temizlenir: onayda hedef şubenin
   *   satış deposu kullanılır (henüz stok hareketi yoktur, belge onaysızdır).
   * - Ödeme / tahsilat eşlemeleri cari düzeyindedir (şubeden bağımsız):
   *   korunur. Onaysız faturaya eşleme olmaz.
   */
  moveBranch(access: Access, id: string, dto: MoveBranchDto) {
    requireAny(access, ['INVOICE_CREATE']);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id, true);
      const from = await coveredBranch(tx, access, row.branchId, ['INVOICE_CREATE']);
      if (row.stockTransferId) throw new ConflictException(TRANSFER_LOCKED);
      if (row.status === 'APPROVED') throw new ConflictException('Onaylı belge başka şubeye taşınamaz. Taşımak için önce onayı kaldırın.');
      if (row.status === 'CANCELLED') throw new ConflictException('İptal edilen belge başka şubeye taşınamaz.');
      if (row.returnOfId) returnLocked('Asıl faturaya bağlı iade başka şubeye taşınamaz.');
      if (dto.branchId === row.branchId) throw new BadRequestException('Belge zaten bu şubede.');
      const to = await coveredBranch(tx, access, dto.branchId, ['INVOICE_CREATE'], { active: true });
      if (to.businessId !== row.businessId) throw new BadRequestException('Belge yalnızca aynı işletmenin başka bir şubesine taşınabilir.');
      if (row.counterBranchId && row.counterBranchId === to.id) throw new BadRequestException('Hedef şube bu belgenin karşı şubesi; belge karşı şubeye taşınamaz.');
      const reason = clean(dto.reason) as string;
      let warehouseCleared = false;
      if (row.stockWarehouseId) {
        const w = await tx.stockWarehouse.findUnique({ where: { id: row.stockWarehouseId }, select: { branchId: true } });
        warehouseCleared = !w || w.branchId !== to.id;
      }
      const actor = await actorName(tx, access);
      await tx.ledgerInvoice.update({
        where: { id },
        data: {
          branchId: to.id,
          ...(warehouseCleared ? { stockWarehouseId: null } : {}),
          updatedById: access.membershipId,
          updatedByName: actor,
        },
      });
      await audit(tx, access, {
        action: 'ledger.invoice_branch_moved',
        entityType: 'INVOICE',
        entityId: id,
        meta: {
          kind: row.kind,
          documentNo: row.documentNo,
          partyName: partyNameOf(row),
          status: row.status,
          grandTotal: row.grandTotal,
          fromBranchId: from.id,
          fromBranchName: from.name,
          toBranchId: to.id,
          toBranchName: to.name,
          reason,
          warehouseCleared,
        },
      });
      return { ...(await this.detailOf(tx, access, await this.load(tx, id))), warehouseCleared };
    });
  }

  /** Belge PDF'i: irsaliyede fiyatsız sevk belgesi, diğerlerinde tutarlı belge. */
  async pdf(access: Access, id: string, lang: Lang = 'tr'): Promise<{ filename: string; body: Buffer; meta: Record<string, unknown> }> {
    requireAny(access, LEDGER_READERS);
    const data = await this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      const branch = await coveredBranch(tx, access, row.branchId, LEDGER_READERS);
      const [lines, business, party, counter, branchRow] = await Promise.all([
        tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } }),
        tx.business.findUnique({ where: { id: row.businessId }, select: { name: true, legalName: true, taxNumber: true, taxOffice: true, address: true } }),
        row.partyId ? tx.ledgerParty.findUnique({ where: { id: row.partyId }, select: { name: true, taxId: true, taxOffice: true, address: true } }) : null,
        row.counterBranchId ? tx.branch.findUnique({ where: { id: row.counterBranchId }, select: { name: true, address: true } }) : null,
        tx.branch.findUnique({ where: { id: row.branchId }, select: { address: true } }),
      ]);
      const us = {
        name: `${business?.legalName || business?.name || branch.businessName} · ${branch.name}`,
        taxId: business?.taxNumber ?? null,
        taxOffice: business?.taxOffice ?? null,
        address: branchRow?.address || business?.address || null,
      };
      const them = party
        ? { name: party.name, taxId: party.taxId, taxOffice: party.taxOffice, address: party.address }
        : counter
          ? { name: `${business?.legalName || business?.name || branch.businessName} · ${counter.name}`, taxId: business?.taxNumber ?? null, taxOffice: business?.taxOffice ?? null, address: counter.address }
          : { name: partyNameOf(row) ?? '-' };
      const kind = row.kind as InvoiceKind;
      // Alışta karşı taraf düzenler, tahsilatı karşı taraf öder; satış ve irsaliyede biz göndeririz.
      const incoming = kind === 'PURCHASE' || kind === 'COLLECTION';
      return {
        kind,
        isReturn: row.isReturn,
        status: row.status as InvoiceStatus,
        documentNo: row.documentNo,
        documentDate: dayOf(row.documentDate),
        dueDate: row.dueDate ? dayOf(row.dueDate) : null,
        description: row.description,
        branchName: branch.name,
        sender: incoming ? them : us,
        receiver: incoming ? us : them,
        lines: lines.map((l) => ({
          productName: l.productName,
          quantity: Number(l.quantity),
          unit: l.unit,
          unitPrice: Number(l.unitPrice),
          vatRate: l.vatRate,
          discount: l.discount,
          base: l.base,
          vat: l.vat,
          total: l.total,
        })),
        subtotal: row.subtotal,
        discount: row.discount,
        vatTotal: row.vatTotal,
        withheldVat: row.withheldVat,
        shipping: row.shipping,
        rounding: row.rounding,
        grandTotal: row.grandTotal,
        settlementDiscount: row.settlementDiscount,
        paymentMethodLabel: row.paymentMethod ? labelText(PAYMENT_METHOD_LABEL[row.paymentMethod as PaymentMethodKey]) : null,
        generatedAt: this.now(),
        timeZone: branch.tz,
      };
    });
    const body = await buildInvoicePdf(data, lang);
    return { filename: invoicePdfFilename(data), body, meta: { invoiceId: id, kind: data.kind, documentNo: data.documentNo, branchName: data.branchName } };
  }
}
