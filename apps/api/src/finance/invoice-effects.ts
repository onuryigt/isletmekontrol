import { Injectable, Optional } from '@nestjs/common';

import { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { assertExpenseTillOpen } from '../pos/drawer/days';
import { StockInvoiceEffect } from '../stock/stock-invoices';
import { reopenOccurrence, settleOccurrence } from './recurring-invoice';
import { balanceEffect, closingTotal, InvoiceKind, isMoneyDoc, PartyType, sideOf } from './ledger';

/** cari2: tahsilatta verilen iskontonun hazır gider kategorisi anahtarı. */
export const SETTLEMENT_DISCOUNT_KEY = 'SETTLEMENT_DISCOUNT';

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
  /** Tevkif edilen KDV: tedarikçiye ödenmez ama vergi dairesine yatırılır, giderin parçasıdır. */
  withheldVat?: number;
  /** cari2: ödeme / tahsilatta iskonto (kuruş). */
  settlementDiscount?: number;
  expenseCategoryId: string | null;
  /** 50. aşama: stok kalemlerinin gireceği depo (boşsa şubenin satış deposu) ve transfer bağlantısı. */
  stockWarehouseId?: string | null;
  stockTransferId?: string | null;
  /** Bağlı iadede asıl fatura: stok ve maliyet onu izler. */
  returnOfId?: string | null;
  lines: { id: string; productName: string; quantity: number; unit: string; unitPrice: number; base: number; vat: number; total: number; stockProductId?: string | null; stockUnitId?: string | null; returnOfLineId?: string | null }[];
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

    const discountExpense = this.createsDiscountExpense(inv);
    if (this.createsExpense(inv) || discountExpense) {
      const amount = discountExpense ? (inv.settlementDiscount ?? 0) : inv.grandTotal + (inv.withheldVat ?? 0);
      const data = {
        categoryId: discountExpense ? await this.discountCategory(tx, inv) : (inv.expenseCategoryId as string),
        businessDate: inv.documentDate,
        description: (discountExpense
          ? `Tahsilat ${inv.documentNo}: verilen iskonto${inv.partyName ? ` (${inv.partyName})` : ''}`
          : `Fatura ${inv.documentNo}${inv.description ? `: ${inv.description}` : ''}`
        ).slice(0, 300),
        amount,
        // Tahsilat iskontosu müşteriye verilir: tedarikçi alanı boş kalır.
        supplierId: discountExpense ? null : inv.partyId,
        supplierName: discountExpense ? null : inv.partyName,
        deletedAt: null,
        deletedById: null,
        deletedByName: null,
      };
      // Onayı kaldırılıp yeniden onaylanan faturada aynı gider satırı geri açılır.
      const existing = await tx.expense.findUnique({ where: { invoiceId: inv.id }, select: { id: true } });
      const expense = existing
        ? await tx.expense.update({ where: { id: existing.id }, data: { ...data, branchId: inv.branchId, updatedById: access.membershipId, updatedByName: actor } })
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
      applied.push({
        key: 'EXPENSE',
        text: discountExpense ? `Verilen iskonto gider olarak yazıldı: ${money(amount)}.` : `Gider kaydı açıldı: ${money(amount)}.`,
        meta: { expenseId: expense.id, amount },
      });
    }

    // Sabit maliyetten açılan fatura beklenen ödemeyi kapatır (gider ikinci kez yazılmaz).
    if (inv.kind === 'PURCHASE' && !inv.isReturn) await settleOccurrence(tx, inv.id, { id: access.membershipId ?? null, name: actor, at: this.now() });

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

    if (inv.kind === 'PURCHASE') await reopenOccurrence(tx, inv.id);
    const expense = await tx.expense.findUnique({ where: { invoiceId: inv.id }, select: { id: true, accountId: true, branchId: true, deletedAt: true, amount: true, paymentMethod: true } });
    if (expense && !expense.deletedAt) {
      if (expense.paymentMethod === 'CASH_REGISTER') await assertExpenseTillOpen(tx, expense);
      await tx.expense.update({ where: { id: expense.id }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: actor } });
      reverted.push({ key: 'EXPENSE', text: `Açılan gider kaydı silindi: ${money(expense.amount)}.`, meta: { expenseId: expense.id, amount: expense.amount } });
    }

    // 50. aşama: faturadan gelen stok girişi (ya da iade çıkışı) geri alınır.
    const stock = await this.stock?.onReverted(tx, access, inv, actor);
    if (stock) reverted.push(stock);
    return reverted;
  }

  /** İptal edilen ya da silinen belgenin siparişlerinde teslim alınmış mal stokta kalır (`orderIds`: belge düşmeden önce okunur). */
  async onDropped(tx: Tx, access: Access, inv: { accountId: string; documentNo: string }, actor: string, orderIds: readonly string[]): Promise<AppliedEffect[]> {
    const kept = await this.stock?.settleOrders(tx, access, inv, actor, orderIds);
    return kept ? [kept] : [];
  }

  /** Onayın ne yapacağını (ya da yaptığını) düz cümlelerle anlatır: onay penceresinde ve ayrıntıda gösterilir. */
  describe(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'grandTotal' | 'expenseCategoryId' | 'partyName' | 'settlementDiscount' | 'withheldVat'>): string[] {
    const out: string[] = [];
    const balance = this.balanceEffectOf(inv);
    if (balance) out.push(balance.text);
    else if (inv.kind === 'DISPATCH') out.push('İrsaliye cari bakiyeyi değiştirmez.');
    else out.push('Kendi şubeniz karşı taraf olduğu için cari bakiye değişmez.');
    if (this.createsExpense(inv)) out.push(`Gider listesine ${money(inv.grandTotal + (inv.withheldVat ?? 0))} tutarında gider kaydı açılır.`);
    const discount = inv.settlementDiscount ?? 0;
    if (isMoneyDoc(inv.kind) && discount > 0) {
      out.push(`Kasaya / bankaya ${inv.kind === 'COLLECTION' ? 'giren' : 'çıkan'} tutar ${money(inv.grandTotal)}, iskonto ${money(discount)}; hesaptan kapanan ${money(closingTotal(inv))}.`);
      if (this.createsDiscountExpense(inv)) out.push(`Verilen iskonto (${money(discount)}) gider listesine yazılır.`);
      else out.push('Alınan iskonto gelir olarak yazılmaz; yalnızca borcu kapatır.');
    }
    return out;
  }

  private createsExpense(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'expenseCategoryId'>): boolean {
    return inv.kind === 'PURCHASE' && inv.partyType === 'SUPPLIER' && !inv.isReturn && !!inv.expenseCategoryId;
  }

  /** Tahsilatta verilen iskonto gider kaydı olarak yazılır (müşteri cari, iskonto > 0). */
  private createsDiscountExpense(inv: Pick<EffectInvoice, 'kind' | 'partyType' | 'settlementDiscount'>): boolean {
    return inv.kind === 'COLLECTION' && inv.partyType !== 'BRANCH' && (inv.settlementDiscount ?? 0) > 0;
  }

  /** Seçilen kategori; seçilmediyse işletmenin hazır "İskonto" kategorisi (yoksa açılır). */
  private async discountCategory(tx: Tx, inv: Pick<EffectInvoice, 'accountId' | 'businessId' | 'expenseCategoryId'>): Promise<string> {
    if (inv.expenseCategoryId) return inv.expenseCategoryId;
    const found = await tx.expenseCategory.findUnique({ where: { businessId_systemKey: { businessId: inv.businessId, systemKey: SETTLEMENT_DISCOUNT_KEY } }, select: { id: true, archivedAt: true } });
    if (found) {
      if (found.archivedAt) await tx.expenseCategory.update({ where: { id: found.id }, data: { archivedAt: null } });
      return found.id;
    }
    const created = await tx.expenseCategory.create({
      data: { accountId: inv.accountId, businessId: inv.businessId, name: 'İskonto', systemKey: SETTLEMENT_DISCOUNT_KEY, sortOrder: 900 },
      select: { id: true },
    });
    return created.id;
  }

  private balanceEffectOf(inv: Pick<EffectInvoice, 'kind' | 'isReturn' | 'partyType' | 'grandTotal' | 'partyName' | 'settlementDiscount'>): AppliedEffect | null {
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
