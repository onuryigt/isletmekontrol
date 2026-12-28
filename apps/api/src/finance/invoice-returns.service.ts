import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type LedgerInvoiceLine } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { lockRows } from '../stock/stock-locks';
import { findRepeat, refuseReused, rememberRequest, RequestKey } from '../stock/stock-repeat';
import { actorName, coveredBranch, dbDate, requireAny } from './finance-common';
import { eDocumentOf, liveReturns, returnLocked, returnRef, sourceOf, takenOf } from './invoice-return-links';
import { payableOf, planDifference, planReturn, returnExceeds, ReturnRemaining, returnState } from './invoice-returns';
import { InvoiceRow, InvoicesService } from './invoices.service';
import { clean, dayOf, LEDGER_READERS, setTags } from './ledger-common';
import { CreateReturnDto, LinkReturnDto } from './ledger.dto';

type Blocked = 'KIND' | 'IS_RETURN' | 'OWN_BRANCH' | 'MANAGED_ELSEWHERE' | 'NOT_APPROVED';
const BLOCKED: Record<Blocked, string> = {
  KIND: 'Yalnızca gelir ve gider faturasından iade açılır.',
  IS_RETURN: 'İade faturasından yeniden iade açılamaz.',
  OWN_BRANCH: 'Kendi şubelerimiz arasındaki belgenin iadesi buradan açılmaz; malı transferle geri gönderin.',
  MANAGED_ELSEWHERE: 'Bu belge merkez ofis ücret faturasından oluştu; iadesi buradan açılmaz.',
  NOT_APPROVED: 'Yalnızca onaylı faturadan iade açılır.',
};

function blockedReason(i: InvoiceRow): Blocked | null {
  if (i.kind !== 'PURCHASE' && i.kind !== 'SALES') return 'KIND';
  if (i.isReturn) return 'IS_RETURN';
  if (i.partyType === 'BRANCH' || i.stockTransferId) return 'OWN_BRANCH';
  if (i.franchiseFeeBillId) return 'MANAGED_ELSEWHERE';
  return i.status === 'APPROVED' ? null : 'NOT_APPROVED';
}

function assertReturnable(i: InvoiceRow) {
  const why = blockedReason(i);
  if (why) throw new ConflictException({ statusCode: 409, code: 'RETURN_NOT_ALLOWED', reason: why, message: BLOCKED[why] });
}

const returnKey = (originalId: string, d: CreateReturnDto): RequestKey | null =>
  d.clientRequestId
    ? {
        id: d.clientRequestId.toLowerCase(),
        kind: 'INVOICE_RETURN',
        content: [originalId.toLowerCase(), clean(d.documentNo), d.documentDate, clean(d.description), !!d.all, (d.lines ?? []).map((l) => [l.lineId.toLowerCase(), l.quantity]), d.shipping ?? null, !!d.submit, d.tagIds ?? []],
      }
    : null;

/**
 * Asıl faturadan iade. Cari, şube, para birimi, vergi, birim fiyat ve stok
 * kartı asıl faturadan gelir; kişi yalnız neyin ne kadar döndüğünü seçer.
 * Kalan, asıl fatura kilitlendikten sonra okunur: aynı anda gelen iki iade
 * birlikte faturadakinden fazlasını geri gönderemez.
 */
@Injectable()
export class InvoiceReturnsService {
  constructor(
    private readonly db: PrismaService,
    private readonly invoices: InvoicesService,
  ) {}

  async stateOf(tx: Tx, original: InvoiceRow) {
    const lines = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: original.id }, orderBy: { sortOrder: 'asc' } });
    const returns = await liveReturns(tx, [original.id]);
    const source = sourceOf(original, lines);
    return { lines, returns, source, remaining: returnState(source, takenOf(returns)) };
  }

  /** Faturadan neyin ne kadarı iade edilebilir; açılmış iadeler ve bağlanabilecek elle girilmiş iadeler. */
  returnable(access: Access, id: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const original = await this.invoices.load(tx, id);
      const branch = await coveredBranch(tx, access, original.branchId, LEDGER_READERS);
      const blocked = blockedReason(original);
      const { lines, returns, remaining } = await this.stateOf(tx, original);
      const unlinked = blocked
        ? []
        : await tx.ledgerInvoice.findMany({
            where: { branchId: original.branchId, kind: original.kind, partyType: original.partyType, partyId: original.partyId, isReturn: true, returnOfId: null, deletedAt: null, status: { not: 'CANCELLED' }, documentDate: { gte: original.documentDate } },
            orderBy: { documentDate: 'asc' },
            take: 50,
          });
      return {
        invoiceId: original.id,
        documentNo: original.documentNo,
        documentDate: dayOf(original.documentDate),
        kind: original.kind,
        partyId: original.partyId,
        partyName: original.party?.name ?? null,
        ...(await eDocumentOf(tx, original, true)),
        canReturn: !blocked && remaining.state !== 'FULL' && !branch.archived && access.coversBranch('INVOICE_CREATE', branch),
        blockedReason: blocked,
        blockedMessage: blocked && BLOCKED[blocked],
        state: remaining.state,
        grandTotal: original.grandTotal,
        returnedTotal: remaining.returnedTotal,
        /** Onaylanmamış iadelerin ayırdığı tutar. */
        pendingTotal: remaining.pendingTotal,
        remainingTotal: remaining.remainingTotal,
        remainingShipping: remaining.shipping,
        shippingVatRate: original.shippingVatRate,
        lines: lines.map((l, i) => {
          const r = remaining.lines[i];
          return {
            lineId: l.id,
            productName: l.productName,
            unit: l.unit,
            unitPrice: Number(l.unitPrice),
            vatIncluded: l.vatIncluded,
            vatRate: l.vatRate,
            stockProductId: l.stockProductId,
            quantity: r.quantity,
            returnedQuantity: r.returnedQuantity,
            pendingQuantity: r.pendingQuantity,
            remainingQuantity: r.remainingQuantity,
            total: l.total,
            remainingBase: r.remaining.base,
            remainingVat: r.remaining.vat,
            remainingWithheld: r.remaining.withheld,
            /** İade edilirse karşı taraftan alınacak tutar (tevkifat düşülmüş). */
            remainingTotal: payableOf(r.remaining),
          };
        }),
        returns: returns.map(returnRef),
        unlinkedReturns: unlinked.map(returnRef),
      };
    });
  }

  create(access: Access, id: string, dto: CreateReturnDto) {
    requireAny(access, ['INVOICE_CREATE']);
    if (!!dto.all === !!(dto.lines?.length || dto.shipping)) throw new BadRequestException('Tam iadeyi ya da iade edilecek kalemleri seçin.');
    return refuseReused(this.db.run(access, (tx) => this.createIn(tx, access, id, dto)));
  }

  /** `create`in gövdesi; itirazın kabulü de aynı işlemde bu yoldan iade açar. */
  async createIn(tx: Tx, access: Access, id: string, dto: CreateReturnDto) {
    const key = returnKey(id, dto);
    const original = await this.invoices.load(tx, id, true);
    const branch = await coveredBranch(tx, access, original.branchId, ['INVOICE_CREATE'], { active: true });
    const [saved] = (key && (await findRepeat(tx, branch.id, key))) || [];
    if (saved) return { ...(await this.invoices.detailOf(tx, access, await this.invoices.load(tx, saved))), duplicate: true };
    assertReturnable(original);
    const { lines, source, remaining } = await this.stateOf(tx, original);
    if (dto.expectedTotal !== undefined && dto.expectedTotal !== remaining.remainingTotal) this.changed(remaining);
    const plan = planReturn(source, remaining, dto.all ? 'ALL' : (dto.lines ?? []), dto.shipping);
    if (plan.grandTotal <= 0) throw new BadRequestException('Belge toplamı sıfır olamaz. Fiyatsız sevkiyat için irsaliye girin.');
    this.assertDate(dto.documentDate, original);
    const h = await this.invoices.header(
      tx, branch, original.kind,
      { branchId: branch.id, kind: original.kind, partyType: original.partyType, partyId: original.partyId, documentNo: dto.documentNo, documentDate: dto.documentDate, isReturn: true, description: clean(dto.description) ?? `${original.documentNo} numaralı faturanın iadesi` },
      null,
    );
    await this.invoices.assertNoDuplicate(tx, { businessId: original.businessId, kind: original.kind, documentNo: h.documentNo, partyId: h.partyId, counterBranchId: null });
    await this.invoices.validTags(tx, original.businessId, original.kind, dto.tagIds ?? []);
    const actor = await actorName(tx, access);
    const row = await this.insert(tx, access, original, lines, plan, { source: 'ORIGINAL', status: 'DRAFT', documentNo: h.documentNo, documentDate: h.documentDate, description: h.description, actor });
    await setTags(tx, access.accountId, original.businessId, 'INVOICE', row.id, dto.tagIds);
    if (key) await rememberRequest(tx, access.accountId, branch.id, key, [row.id]);
    await audit(tx, access, {
      action: 'ledger.invoice_return_created',
      entityType: 'INVOICE',
      entityId: row.id,
      meta: { kind: original.kind, documentNo: h.documentNo, documentDate: h.documentDate, partyName: h.partyName, branchName: branch.name, grandTotal: plan.grandTotal, lines: plan.lines.length, originalId: original.id, originalNo: original.documentNo, whole: !!dto.all },
    });
    if (dto.submit) await this.invoices.doSubmit(tx, access, await this.invoices.load(tx, row.id), branch, actor);
    return { ...(await this.invoices.detailOf(tx, access, await this.invoices.load(tx, row.id))), duplicate: false };
  }

  /** Asıl faturaya bağlı belge. `DIFFERENCE`: fark faturası; stok kartı ve miktar taşımaz, yalnız tutarı düşürür. */
  private async insert(
    tx: Tx, access: Access, original: InvoiceRow, lines: LedgerInvoiceLine[], plan: ReturnType<typeof planDifference>,
    o: { source: 'ORIGINAL' | 'DIFFERENCE'; status: 'DRAFT' | 'APPROVED'; documentNo: string; documentDate: string; description: string | null; actor: string },
  ) {
    const { lines: planned, vatBreakdown, ...totals } = plan;
    const difference = o.source === 'DIFFERENCE';
    const now = new Date();
    const row = await tx.ledgerInvoice.create({
      data: {
        accountId: access.accountId,
        businessId: original.businessId,
        branchId: original.branchId,
        kind: original.kind,
        status: o.status,
        isReturn: true,
        returnOfId: original.id,
        returnSource: o.source,
        partyType: original.partyType,
        partyId: original.partyId,
        counterBranchId: original.counterBranchId,
        // Şubeler arası fark, asıl belgeyle aynı yerden yönetilir ve onunla birlikte iptal olur.
        franchiseFeeBillId: original.franchiseFeeBillId,
        stockTransferId: original.stockTransferId,
        documentNo: o.documentNo,
        documentDate: dbDate(o.documentDate),
        description: o.description,
        stockWarehouseId: difference ? null : original.stockWarehouseId,
        ...totals,
        shippingVatRate: original.shippingVatRate,
        vatBreakdown: vatBreakdown as unknown as Prisma.InputJsonValue,
        createdById: access.membershipId,
        createdByName: o.actor,
        ...(o.status === 'APPROVED' ? { decidedAt: now, decidedById: access.membershipId, decidedByName: o.actor } : {}),
      },
    });
    const lineOf = new Map(lines.map((l) => [l.id, l]));
    await tx.ledgerInvoiceLine.createMany({
      data: planned.map((p, i) => {
        const l = lineOf.get(p.lineId)!;
        return {
          accountId: access.accountId,
          invoiceId: row.id,
          sortOrder: i,
          quantity: p.quantity,
          vatIncluded: l.vatIncluded,
          vatRate: l.vatRate,
          vatGroupId: l.vatGroupId,
          withholdingCode: l.withholdingCode,
          withholdingRate: l.withholdingRate,
          exemptionCode: l.exemptionCode,
          ...(difference
            ? { differenceOfLineId: l.id, productName: `Fark: ${l.productName}`.slice(0, 200), unit: 'Adet', unitPrice: l.vatIncluded ? p.total : p.amounts.gross }
            : { returnOfLineId: l.id, productName: l.productName, unit: l.unit, unitPrice: l.unitPrice, stockProductId: l.stockProductId, stockUnitId: l.stockUnitId }),
          ...p.amounts,
          net: p.net,
          total: p.total,
        };
      }),
    });
    return row;
  }

  /** Cari faturasına fark taslağı: iade taslağı gibi onaydan geçer. */
  async differenceDraft(tx: Tx, access: Access, id: string, want: Parameters<typeof planDifference>[2], doc: { documentNo: string; documentDate: string; description: string }) {
    const original = await this.invoices.load(tx, id, true);
    const branch = await coveredBranch(tx, access, original.branchId, ['INVOICE_CREATE'], { active: true });
    assertReturnable(original);
    const { lines, source, remaining } = await this.stateOf(tx, original);
    const plan = planDifference(source, remaining, want);
    this.assertDate(doc.documentDate, original);
    const h = await this.invoices.header(tx, branch, original.kind, { branchId: branch.id, kind: original.kind, partyType: original.partyType, partyId: original.partyId, isReturn: true, ...doc }, null);
    await this.invoices.assertNoDuplicate(tx, { businessId: original.businessId, kind: original.kind, documentNo: h.documentNo, partyId: h.partyId, counterBranchId: null });
    const row = await this.insert(tx, access, original, lines, plan, { source: 'DIFFERENCE', status: 'DRAFT', documentNo: h.documentNo, documentDate: h.documentDate, description: h.description, actor: await actorName(tx, access) });
    return { id: row.id, documentNo: h.documentNo, total: plan.grandTotal };
  }

  /**
   * Kendi şubelerimiz arasındaki faturaya fark: iki tarafın belgesi birlikte ve onaylı kesilir. İkisi de kilitlidir;
   * tutarlar şubenin faturasından hesaplanır, karşı belgeye aynı sıradaki kalemle yazılır.
   */
  async differencePair(tx: Tx, access: Access, ids: { invoiceId: string; counterId: string }, want: Parameters<typeof planDifference>[2], doc: { documentDate: string; description: string }) {
    const [own, counter] = [await this.invoices.load(tx, ids.invoiceId), await this.invoices.load(tx, ids.counterId)];
    const [mine, theirs] = [await this.stateOf(tx, own), await this.stateOf(tx, counter)];
    const plan = planDifference(mine.source, mine.remaining, want);
    const sameLine = new Map(mine.lines.map((l, i) => [l.id, theirs.lines[i]?.id]));
    if (mine.lines.length !== theirs.lines.length) throw new ConflictException('İki şubenin faturası birbirini tutmuyor; fark faturası kesilemedi.');
    const common = { source: 'DIFFERENCE', status: 'APPROVED', documentNo: `${own.documentNo}-F${(await tx.ledgerInvoice.count({ where: { returnOfId: own.id } })) + 1}`.slice(-60), ...doc, actor: await actorName(tx, access) } as const;
    const a = await this.insert(tx, access, own, mine.lines, plan, common);
    const b = await this.insert(tx, access, counter, theirs.lines, { ...plan, lines: plan.lines.map((l) => ({ ...l, lineId: sameLine.get(l.lineId)! })) }, common);
    return { id: a.id, counterId: b.id, documentNo: common.documentNo, total: plan.grandTotal };
  }

  private changed(remaining: ReturnRemaining): never {
    throw new ConflictException({ statusCode: 409, code: 'RETURN_CHANGED', message: 'Bu arada faturadan başka bir iade açıldı ya da iptal edildi. Kalanı yenileyip yeniden deneyin.', remainingTotal: remaining.remainingTotal });
  }

  private assertDate(day: string, original: InvoiceRow) {
    if (day < dayOf(original.documentDate)) throw new BadRequestException('İade tarihi asıl faturanın tarihinden önce olamaz.');
  }

  /**
   * Elle girilmiş iadeyi asıl faturasına bağlar: kalanı düşer, faturanın açık
   * tutarı azalır. Belgenin kendisi, bakiyesi ve stok hareketi değişmez.
   */
  link(access: Access, id: string, dto: LinkReturnDto) {
    requireAny(access, ['INVOICE_CREATE', 'INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      // İki fatura tek seferde, kimlik sırasıyla kilitlenir.
      await lockRows(tx, 'ledger_invoices', [id, dto.invoiceId]);
      const row = await this.manualReturn(tx, access, id);
      if (row.returnOfId) throw new ConflictException('Bu iade zaten bir faturaya bağlı; önce bağını kaldırın.');
      const original = await this.invoices.load(tx, dto.invoiceId);
      assertReturnable(original);
      if (original.branchId !== row.branchId || original.kind !== row.kind || original.partyId !== row.partyId) throw new BadRequestException('İade ile asıl fatura aynı şubenin, aynı carinin ve aynı türün belgesi olmalı.');
      this.assertDate(dayOf(row.documentDate), original);
      const { source, remaining, lines: originals } = await this.stateOf(tx, original);
      const own = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: id }, orderBy: { sortOrder: 'asc' } });
      const wanted = new Map((dto.lines ?? []).map((l) => [l.returnLineId, l.lineId]));
      const left = remaining.lines;
      for (const l of own) {
        const name = l.productName.toLocaleLowerCase('tr-TR');
        const fits = originals.filter((o) => {
          if (wanted.has(l.id)) return o.id === wanted.get(l.id);
          if (o.stockProductId && l.stockProductId) return o.stockProductId === l.stockProductId;
          return o.productName.toLocaleLowerCase('tr-TR') === name;
        }).filter((o) => o.vatRate === l.vatRate && o.unit.toLocaleLowerCase('tr-TR') === l.unit.toLocaleLowerCase('tr-TR') && (!o.stockUnitId || !l.stockUnitId || o.stockUnitId === l.stockUnitId));
        if (!fits.length) throw new ConflictException({ statusCode: 409, code: 'RETURN_LINE_NOT_FOUND', message: tmsg('{product} kalemi asıl faturada aynı birim ve KDV oranıyla bulunamadı; iade bağlanamadı.', { product: l.productName }), returnLineId: l.id });
        const rest = (o: { id: string }) => left.find((x) => x.lineId === o.id)!;
        const hit = fits.find((o) => rest(o).remainingQuantity >= Number(l.quantity)) ?? fits[0];
        const r = rest(hit);
        if (r.remainingQuantity < Number(l.quantity)) returnExceeds(r, l.productName, l.unit);
        if (r.remaining.base < l.base || r.remaining.vat < l.vat) this.tooMuch();
        r.remainingQuantity = Math.round((r.remainingQuantity - Number(l.quantity)) * 1000) / 1000;
        r.remaining.base -= l.base;
        r.remaining.vat -= l.vat;
        await tx.ledgerInvoiceLine.update({ where: { id: l.id }, data: { returnOfLineId: hit.id } });
      }
      if (row.shipping > remaining.shipping || row.grandTotal > source.grandTotal - remaining.returnedTotal - remaining.pendingTotal) this.tooMuch();
      await tx.ledgerInvoice.update({ where: { id }, data: { returnOfId: original.id, returnSource: 'LINKED' } });
      await audit(tx, access, { action: 'ledger.invoice_return_linked', entityType: 'INVOICE', entityId: id, meta: { documentNo: row.documentNo, originalId: original.id, originalNo: original.documentNo, grandTotal: row.grandTotal } });
      return this.invoices.detailOf(tx, access, await this.invoices.load(tx, id));
    });
  }

  private tooMuch(): never {
    throw new ConflictException({ statusCode: 409, code: 'RETURN_EXCEEDS', message: 'Bu iadenin tutarı asıl faturada kalan iade edilebilir tutardan fazla; bağlanamadı.' });
  }

  unlink(access: Access, id: string) {
    requireAny(access, ['INVOICE_CREATE', 'INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const seen = await this.invoices.load(tx, id);
      await lockRows(tx, 'ledger_invoices', [id, ...(seen.returnOfId ? [seen.returnOfId] : [])]);
      const row = await this.manualReturn(tx, access, id);
      if (!row.returnOfId) throw new ConflictException('Bu iade bir faturaya bağlı değil.');
      if (row.returnSource !== 'LINKED') returnLocked('Asıl faturadan açılan iadenin bağı kaldırılamaz; iadeyi iptal edin ya da silin.');
      await tx.ledgerInvoiceLine.updateMany({ where: { invoiceId: id }, data: { returnOfLineId: null } });
      await tx.ledgerInvoice.update({ where: { id }, data: { returnOfId: null, returnSource: null } });
      await audit(tx, access, { action: 'ledger.invoice_return_unlinked', entityType: 'INVOICE', entityId: id, meta: { documentNo: row.documentNo, originalId: row.returnOfId, originalNo: row.returnOf?.documentNo ?? null } });
      return this.invoices.detailOf(tx, access, await this.invoices.load(tx, id));
    });
  }

  private async manualReturn(tx: Tx, access: Access, id: string) {
    const row = await this.invoices.load(tx, id);
    // Bağ, asıl faturanın açık tutarını değiştirir: onaylı iadede onay yetkisi ister.
    await coveredBranch(tx, access, row.branchId, [row.status === 'APPROVED' ? 'INVOICE_APPROVE' : 'INVOICE_CREATE']);
    if (!row.isReturn || row.partyType === 'BRANCH') throw new BadRequestException('Yalnızca cariye kesilen iade faturası bağlanır.');
    if (row.status === 'CANCELLED') throw new ConflictException('İptal edilen belge bağlanamaz.');
    return row;
  }
}
