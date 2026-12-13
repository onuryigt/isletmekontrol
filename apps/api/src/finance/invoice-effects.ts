import { Injectable, Optional } from '@nestjs/common';

import { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { StockInvoiceEffect } from '../stock/stock-invoices';
import { balanceEffect, InvoiceKind, PartyType, sideOf } from './ledger';

/** Onay etkilerinin gördüğü belge (kalemleriyle). */
export interface EffectInvoice {
  id: string;
  accountId: string;
  businessId: string;
  branchId: string;
  kind: InvoiceKind;
  isReturn: boolean;
  partyType: PartyType;
  partyId: string | null;
  partyName: string | null;
  documentNo: string;
  documentDate: Date;
  description: string | null;
  grandTotal: number;
  expenseCategoryId: string | null;
  /** 50. aşama: stok kalemlerinin gireceği depo (boşsa şubenin satış deposu) ve transfer bağlantısı. */
  stockWarehouseId?: string | null;
  stockTransferId?: string | null;
  lines: { id: string; productName: string; quantity: number; unit: string; unitPrice: number; base: number; vat: number; total: number; stockProductId?: string | null; stockUnitId?: string | null }[];
}

/** Uygulanan (ya da geri alınan) bir etki: denetim kaydına ve yanıta yazılır. */
export interface AppliedEffect {
  key: 'BALANCE' | 'EXPENSE' | 'STOCK';
  text: string;
  meta?: Record<string, unknown>;
}

const money = (kurus: number) => `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

/**
 * Belge onayının yan etkileri TEK YERDE burada çalışır.
 *
 * Taslak, onay bekleyen ve reddedilen belge hiçbir şeyi değiştirmez. Belge
 * onaylanınca `onApproved`, onayı kaldırılınca ya da iptal edilince
 * `onReverted` çağrılır; ikisi de onay işlemiyle aynı veritabanı işlemi
 * içinde çalışır, biri başarısız olursa onay da geri alınır.
 *
 * 48. aşamadaki etkiler:
 *  - Cari bakiye: saklanmaz, onaylı belgelerden hesaplanır; burada yalnızca
 *    ne olduğu bildirilir.
 *  - Gider kaydı: gider kategorisi seçilmiş tedarikçi gider faturası, 47.
 *    aşamanın gider listesine tek bir gider olarak düşer (tutar iki kez
 *    girilmez). Onay kalkınca o gider silinir.
 *
 * 50. aşama: tedarikçi alış faturasında stok kartına bağlı kalemler stoğa
 * girer (son alış fiyatı ve reçete maliyetleri güncellenir); iade faturası
 * stoktan düşer. Ayrıntı: `stock/stock-invoices.ts`.
 */
@Injectable()
export class InvoiceEffects {
  now: () => Date = () => new Date();

  constructor(@Optional() private readonly stock?: StockInvoiceEffect) {}

  /** Onay anında çalışır. */
  async onApproved(tx: Tx, access: Access, inv: EffectInvoice, actor: string): Promise<AppliedEffect[]> {
    const applied: AppliedEffect[] = [];
    const balance = this.balanceEffectOf(inv);
    if (balance) applied.push(balance);

    if (this.createsExpense(inv)) {
      const data = {
        categoryId: inv.expenseCategoryId as string,
        businessDate: inv.documentDate,
        description: `Fatura ${inv.documentNo}${inv.description ? `: ${inv.description}` : ''}`.slice(0, 300),
        amount: inv.grandTotal,
        supplierId: inv.partyId,
        supplierName: inv.partyName,
        deletedAt: null,
        deletedById: null,
        deletedByName: null,
      };
      // Onayı kaldırılıp yeniden onaylanan faturada aynı gider satırı geri açılır.
      const existing = await tx.expense.findUnique({ where: { invoiceId: inv.id }, select: { id: true } });
      const expense = existing
        ? await tx.expense.update({ where: { id: existing.id }, data: { ...data, updatedById: access.membershipId, updatedByName: actor } })
        : await tx.expense.create({
            data: {
              ...data,
              accountId: inv.accountId,
              businessId: inv.businessId,
              branchId: inv.branchId,
              paymentMethod: 'OTHER',
              source: 'INVOICE',
              invoiceId: inv.id,
              createdById: access.membershipId,
              createdByName: actor,
            },
          });
      applied.push({ key: 'EXPENSE', text: `Gider kaydı açıldı: ${money(inv.grandTotal)}.`, meta: { expenseId: expense.id, amount: inv.grandTotal } });
    }

    // 50. aşama: tedarikçi alış faturasının stok kartına bağlı kalemleri stoğa girer.
    const stock = await this.stock?.onApproved(tx, access, inv, actor);
    if (stock) applied.push(stock);
    return applied;
  }

  /** Onay kaldırılınca ya da belge iptal edilince çalışır: `onApproved` ne yaptıysa geri alır. */
  async onReverted(tx: Tx, access: Access, inv: EffectInvoice, actor: string): Promise<AppliedEffect[]> {
    const reverted: AppliedEffect[] = [];
    const balance = this.balanceEffectOf(inv);
    if (balance) reverted.push({ key: 'BALANCE', text: 'Cari bakiyedeki etkisi geri alındı.', meta: balance.meta });

    const expense = await tx.expense.findUnique({ where: { invoiceId: inv.id }, select: { id: true, deletedAt: true, amount: true } });
    if (expense && !expense.deletedAt) {
      await tx.expense.update({ where: { id: expense.id }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: actor } });
      reverted.push({ key: 'EXPENSE', text: `Açılan gider kaydı silindi: ${money(expense.amount)}.`, meta: { expenseId: expense.id, amount: expense.amount } });
    }

    // 50. aşama: faturadan gelen stok girişi (ya da iade çıkışı) geri alınır.
    const stock = await this.stock?.onReverted(tx, access, inv, actor);
    if (stock) reverted.push(stock);
    return reverted;
  }

  /** Onayın ne yapacağını (ya da yaptığını) düz cümlelerle anlatır: onay penceresinde ve ayrıntıda gösterilir. */
  describe(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'grandTotal' | 'expenseCategoryId' | 'partyName'>): string[] {
    const out: string[] = [];
    const balance = this.balanceEffectOf(inv);
    if (balance) out.push(balance.text);
    else if (inv.kind === 'DISPATCH') out.push('İrsaliye cari bakiyeyi değiştirmez.');
    else out.push('Kendi şubeniz karşı taraf olduğu için cari bakiye değişmez.');
    if (this.createsExpense(inv)) out.push(`Gider listesine ${money(inv.grandTotal)} tutarında gider kaydı açılır.`);
    return out;
  }

  private createsExpense(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'expenseCategoryId'>): boolean {
    return inv.kind === 'PURCHASE' && inv.partyType === 'SUPPLIER' && !inv.isReturn && !!inv.expenseCategoryId;
  }

  private balanceEffectOf(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'grandTotal' | 'partyName'>): AppliedEffect | null {
    const side = sideOf(inv.kind);
    if (!side || inv.partyType === 'BRANCH') return null;
    const effect = balanceEffect(inv);
    const who = inv.partyName ?? 'Cari';
    const text =
      side === 'PAYABLE'
        ? effect >= 0
          ? `${who} hesabına borcumuz ${money(effect)} artar.`
          : `${who} hesabına borcumuz ${money(-effect)} azalır.`
        : effect >= 0
          ? `${who} hesabından alacağımız ${money(effect)} artar.`
          : `${who} hesabından alacağımız ${money(-effect)} azalır.`;
    return { key: 'BALANCE', text, meta: { side, effect } };
  }
}
