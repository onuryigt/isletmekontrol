import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { Tx } from '../db/prisma.service';
import { dbDate } from '../finance/finance-common';
import { EffectInvoice, InvoiceEffects } from '../finance/invoice-effects';
import { dayOf, returnedAmounts } from '../finance/ledger-common';
import { tlText } from './treasury';
import { tmsg } from '../i18n/msg';

/**
 * Banka eşlemesi ve çek hareketlerinin cariye yazdığı ödeme / tahsilat
 * belgeleri. Belge, faturadaki onay akışının aynısıyla (aynı yan etkiler,
 * aynı denetim kaydı) ama çağıranın işlemi içinde, doğrudan onaylı yazılır:
 * eşlemeyi onaylayan kişi zaten onay yetkisiyle denetlenmiştir.
 */
export interface MoneyDocInput {
  kind: 'PAYMENT' | 'COLLECTION';
  branchId: string;
  businessId: string;
  partyId: string;
  partyName: string;
  amount: number;
  date: string;
  description: string;
  /** Kapatılacak faturalar; boşsa en eski vadeli açık faturalara dağıtılır. */
  invoiceIds?: string[];
  /** Belge no öneki (BNK, CEK). */
  prefix: string;
  actor: string;
}

@Injectable()
export class MoneyDocs {
  now: () => Date = () => new Date();

  constructor(private readonly effects: InvoiceEffects) {}

  /** Açık tutarlı onaylı faturalar (en eski vade önce). */
  async openInvoices(tx: Tx, o: { partyId: string; settles: 'SALES' | 'PURCHASE'; businessId: string; ids?: string[] }) {
    const rows = await tx.ledgerInvoice.findMany({
      where: { partyId: o.partyId, businessId: o.businessId, kind: o.settles, status: 'APPROVED', isReturn: false, deletedAt: null, ...(o.ids ? { id: { in: o.ids } } : {}) },
      select: { id: true, documentNo: true, dueDate: true, grandTotal: true },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { documentDate: 'asc' }, { createdAt: 'asc' }],
      take: 2000,
    });
    if (!rows.length) return [];
    const used = await tx.ledgerAllocation.groupBy({
      by: ['invoiceId'],
      where: { invoiceId: { in: rows.map((r) => r.id) }, payment: { status: 'APPROVED', deletedAt: null } },
      _sum: { amount: true },
    });
    const usedOf = new Map(used.map((u) => [u.invoiceId, u._sum.amount ?? 0]));
    const returned = await returnedAmounts(tx, rows.map((r) => r.id));
    return rows.map((r) => ({ id: r.id, documentNo: r.documentNo, dueDate: r.dueDate ? dayOf(r.dueDate) : null, open: Math.max(0, r.grandTotal - (usedOf.get(r.id) ?? 0) - (returned.get(r.id) ?? 0)) }));
  }

  /** Onaylı belgeyi yazar, faturalara eşler, etkilerini uygular. Belge kimliği ve numarasını döner. */
  async create(tx: Tx, access: Access, d: MoneyDocInput): Promise<{ id: string; documentNo: string; allocated: number }> {
    const settles = d.kind === 'COLLECTION' ? 'SALES' : 'PURCHASE';
    let plan: { invoiceId: string; amount: number }[] = [];
    if (d.invoiceIds?.length) {
      if (new Set(d.invoiceIds).size !== d.invoiceIds.length) throw new BadRequestException('Aynı fatura iki kez seçilemez.');
      const targets = await this.openInvoices(tx, { partyId: d.partyId, settles, businessId: d.businessId, ids: d.invoiceIds });
      if (targets.length !== d.invoiceIds.length) throw new BadRequestException('Seçilen faturalar bu cariye ait onaylı faturalar olmalı.');
      let left = d.amount;
      for (const id of d.invoiceIds) {
        const t = targets.find((x) => x.id === id)!;
        if (t.open <= 0) throw new ConflictException(tmsg('{documentNo} numaralı fatura zaten kapanmış.', { documentNo: t.documentNo }));
        const amount = Math.min(left, t.open);
        if (amount > 0) plan.push({ invoiceId: id, amount });
        left -= amount;
      }
    } else {
      let left = d.amount;
      for (const t of await this.openInvoices(tx, { partyId: d.partyId, settles, businessId: d.businessId })) {
        if (left <= 0) break;
        if (t.open <= 0) continue;
        const amount = Math.min(left, t.open);
        plan.push({ invoiceId: t.id, amount });
        left -= amount;
      }
    }
    const documentNo = `${d.prefix}-${d.date.replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const row = await tx.ledgerInvoice.create({
      data: {
        accountId: access.accountId,
        businessId: d.businessId,
        branchId: d.branchId,
        kind: d.kind,
        status: 'APPROVED',
        isReturn: false,
        partyType: d.kind === 'COLLECTION' ? 'CUSTOMER' : 'SUPPLIER',
        partyId: d.partyId,
        documentNo,
        documentDate: dbDate(d.date),
        description: d.description.slice(0, 500),
        paymentMethod: 'BANK_TRANSFER',
        grandTotal: d.amount,
        createdById: access.membershipId,
        createdByName: d.actor,
        decidedAt: this.now(),
        decidedById: access.membershipId,
        decidedByName: d.actor,
      },
    });
    if (plan.length) await tx.ledgerAllocation.createMany({ data: plan.map((p) => ({ accountId: access.accountId, paymentId: row.id, invoiceId: p.invoiceId, amount: p.amount })) });
    const applied = await this.effects.onApproved(tx, access, this.effectOf(row, d.partyName), d.actor);
    const allocated = plan.reduce((a, p) => a + p.amount, 0);
    await audit(tx, access, {
      action: 'ledger.invoice_approved',
      entityType: 'INVOICE',
      entityId: row.id,
      meta: { kind: d.kind, documentNo, documentDate: d.date, partyName: d.partyName, grandTotal: d.amount, from: 'NEW', source: d.prefix, allocated, effects: applied.map((e) => e.text) },
    });
    return { id: row.id, documentNo, allocated };
  }

  /** Belgeyi iptal eder (onaylıysa); etkileri geri alınır. */
  async cancel(tx: Tx, access: Access, documentId: string, reason: string, actor: string): Promise<string | null> {
    const row = await tx.ledgerInvoice.findUnique({ where: { id: documentId }, include: { party: { select: { name: true } } } });
    if (!row || row.status !== 'APPROVED' || row.deletedAt) return null;
    await tx.ledgerAllocation.deleteMany({ where: { paymentId: documentId } });
    await tx.ledgerInvoice.update({ where: { id: documentId }, data: { status: 'CANCELLED', decidedAt: this.now(), decidedById: access.membershipId, decidedByName: actor, decisionReason: reason.slice(0, 300) } });
    const reverted = await this.effects.onReverted(tx, access, this.effectOf(row, row.party?.name ?? null), actor);
    await audit(tx, access, {
      action: 'ledger.invoice_cancelled',
      entityType: 'INVOICE',
      entityId: documentId,
      meta: { kind: row.kind, documentNo: row.documentNo, documentDate: dayOf(row.documentDate), partyName: row.party?.name ?? null, grandTotal: row.grandTotal, reason, effects: reverted.map((e) => e.text) },
    });
    return `${row.documentNo} iptal edildi (${tlText(row.grandTotal)}).`;
  }

  private effectOf(
    row: { id: string; accountId: string; businessId: string; branchId: string; kind: string; isReturn: boolean; partyType: string; partyId: string | null; documentNo: string; documentDate: Date; description: string | null; grandTotal: number },
    partyName: string | null,
  ): EffectInvoice {
    return {
      id: row.id,
      accountId: row.accountId,
      businessId: row.businessId,
      branchId: row.branchId,
      kind: row.kind as EffectInvoice['kind'],
      isReturn: row.isReturn,
      partyType: row.partyType as EffectInvoice['partyType'],
      partyId: row.partyId,
      partyName,
      documentNo: row.documentNo,
      documentDate: row.documentDate,
      description: row.description,
      grandTotal: row.grandTotal,
      expenseCategoryId: null,
      stockWarehouseId: null,
      stockTransferId: null,
      lines: [],
    };
  }
}
