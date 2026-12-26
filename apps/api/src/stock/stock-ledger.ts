/**
 * Hareket defteri: stok miktarını değiştiren TEK yazım noktası.
 *
 * Her miktar değişikliği (giriş, zayi, elle düzeltme, sıfırlama, açılış;
 * 50. aşamada satış, sayım düzeltmesi, transfer) `StockLedger.post` ile bir
 * hareket satırı olarak yazılır. Depo bakiyesi (`stock_levels`) aynı işlem
 * içinde güncellenir ve her zaman hareketlerin toplamına eşittir.
 *
 * Eşzamanlılık: hareketi yazılan ürünlerin kart satırları işlem boyunca
 * kilitlenir (kimlik sırasıyla, kilitlenme olmasın diye). Böylece aynı ürüne
 * aynı anda yazan iki işlem sıraya girer; "hareketten sonraki bakiye" ve
 * kritik seviye geçişi doğru hesaplanır.
 *
 * Hareket satırları değiştirilmez ve silinmez (uygulama rolünün bu yetkisi
 * yoktur); düzeltme ters hareketle yapılır.
 */
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { noticeRecipients } from '../access/notice-access';
import { effectiveCritical, loadBranchLevels } from './stock-branch-levels';
import { applyLotMovement, LotInput, LotShare } from './stock-lots';
import { crossedBelowCritical, Dec, dec, formatQty, MAX_QUANTITY, MOVEMENT_TYPES, MovementType, roundQty, signFits, ZERO } from './stock';
import { assertStockPeriodsOpen } from '../accounting/period-lock';
import { tmsg } from '../i18n/msg';
import { lockProducts } from './stock-locks';
import { criticalStockNotice } from './stock-notices';
import { enqueueStockEvents } from '../api-access/webhook-events';
import type { Lang } from '../i18n/dictionary';

export interface MovementInput {
  warehouseId: string;
  productId: string;
  type: MovementType;
  /** İşaretli miktar (stok birimi). `setTo` ile birlikte verilmez. */
  quantity?: Dec;
  /** Hedef bakiye: fark kadar hareket yazılır (elle düzeltme, sıfırlama). Fark yoksa hareket yazılmaz. */
  setTo?: Dec;
  /** Kullanıcının girdiği miktar ve birim. Verilmezse stok birimiyle hareketin mutlak miktarı yazılır. */
  enteredQuantity?: Dec;
  enteredUnitId?: string;
  /** Belgenin fiyatı, stok birimi başına kuruş. Verilmezse kartın son fiyatı yazılır; o fiyat ortalama maliyete girmez. */
  unitCost?: Dec | null;
  businessDate: Date;
  sourceType: string;
  sourceId?: string | null;
  /** Geri çevrilen malın düşümünde ve geri konmasında: malı sokan giriş hareketi. */
  originId?: string | null;
  reasonCode?: string | null;
  note?: string | null;
  /** Parti takipli üründe girişin partisi. */
  lot?: LotInput | null;
  /** Parti takipli üründe çıkışın önce düşeceği parti. */
  lotId?: string | null;
  /** Transfer girişinde kaynak depodaki ürün kartı (parti eşlemesi için). */
  lotSourceProductId?: string | null;
  /** Transferde bu satırın kaynak partileri; verilmezse belgenin bütün partileri. */
  lotShares?: LotShare[] | null;
}

export interface PostedMovement {
  id: string;
  warehouseId: string;
  productId: string;
  quantity: Dec;
  balanceAfter: Dec;
}

export interface CriticalCrossing {
  branchId: string;
  productId: string;
  productName: string;
  total: Dec;
  critical: Dec;
  unit: string;
}

export interface LedgerActor {
  accountId: string;
  userId?: string | null;
  name: string;
}

export interface PostOptions {
  /** Çıkış bakiyeyi eksiye düşürebilir mi? Varsayılan: hayır (409 INSUFFICIENT_STOCK). */
  allowNegative?: boolean;
}

@Injectable()
export class StockLedger {
  constructor(private readonly notifications: NotificationsService) {}

  /**
   * Hareketleri sırayla yazar; her girdi için yazılan hareketi (fark yoksa
   * `null`) döner. Kritik seviyenin altına geçen ürünler için bildirim
   * gönderir (şube toplamına göre, geçiş başına bir kez).
   */
  async post(tx: Tx, actor: LedgerActor, inputs: MovementInput[], opts: PostOptions = {}): Promise<{ movements: (PostedMovement | null)[]; crossings: CriticalCrossing[] }> {
    if (!inputs.length) return { movements: [], crossings: [] };
    const productIds = [...new Set(inputs.map((i) => i.productId))];
    const warehouseIds = [...new Set(inputs.map((i) => i.warehouseId))];

    // Ürün kartlarını kilitle: aynı ürünün hareketleri sıraya girer.
    await lockProducts(tx, productIds);

    const [products, warehouses] = await Promise.all([
      tx.stockProduct.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, businessId: true, unitId: true, criticalLevel: true, lastCost: true, trackLots: true, unit: { select: { abbreviation: true } } },
      }),
      tx.stockWarehouse.findMany({ where: { id: { in: warehouseIds } }, select: { id: true, name: true, branchId: true, businessId: true } }),
    ]);
    const productOf = new Map(products.map((p) => [p.id, p]));
    const warehouseOf = new Map(warehouses.map((w) => [w.id, w]));
    // Dönem kilidi: maliyet kapanışı yapılmış aya hareket yazılmaz. Satış ekranından
    // gelen otomatik düşüm (SALE) geç gelse de alınır; kapanış tablosu donmuş kalır.
    await assertStockPeriodsOpen(
      tx,
      inputs.filter((i) => i.sourceType !== 'SALE').map((i) => ({ businessId: warehouseOf.get(i.warehouseId)?.businessId ?? '', businessDate: i.businessDate })),
    );

    const posted: (PostedMovement | null)[] = [];
    /** Şube + ürün başına bu işlemdeki net değişim. */
    const net = new Map<string, { branchId: string; productId: string; delta: Dec }>();

    for (const input of inputs) {
      const product = productOf.get(input.productId);
      const warehouse = warehouseOf.get(input.warehouseId);
      if (!product || !warehouse) throw new BadRequestException('Ürün ya da depo bulunamadı.');
      if (product.businessId !== warehouse.businessId) throw new BadRequestException(tmsg('{ad} bu deponun işletmesine ait değil.', { ad: product.name }));
      if ((input.quantity === undefined) === (input.setTo === undefined)) throw new Error('Harekette miktar ya da hedef bakiyeden yalnızca biri verilir.');

      const level = await tx.stockLevel.upsert({
        where: { warehouseId_productId: { warehouseId: warehouse.id, productId: product.id } },
        create: { accountId: actor.accountId, warehouseId: warehouse.id, productId: product.id, quantity: 0 },
        update: {},
        select: { id: true, quantity: true },
      });
      const delta = roundQty(input.setTo !== undefined ? input.setTo.sub(level.quantity) : input.quantity!);
      if (delta.isZero()) {
        posted.push(null);
        continue;
      }
      if (!signFits(input.type, delta)) throw new Error(`${input.type} hareketinin yönü hatalı.`);
      if (delta.abs().gt(MAX_QUANTITY)) throw new BadRequestException('Miktar çok büyük.');
      const after = level.quantity.add(delta);
      if (delta.isNegative() && after.isNegative() && !opts.allowNegative) {
        throw new ConflictException({
          statusCode: 409,
          code: 'INSUFFICIENT_STOCK',
          message: tmsg('{ad}: {ad2} deposunda {miktar} {abbreviation} var, {miktar2} {abbreviation} çıkılamaz.', { ad: product.name, ad2: warehouse.name, miktar: formatQty(level.quantity), abbreviation: product.unit.abbreviation, miktar2: formatQty(delta.abs()) }),
          productId: product.id,
          warehouseId: warehouse.id,
          available: Number(level.quantity),
        });
      }
      const updated = await tx.stockLevel.update({ where: { id: level.id }, data: { quantity: { increment: delta } }, select: { quantity: true } });
      const row = await tx.stockMovement.create({
        data: {
          accountId: actor.accountId,
          businessId: warehouse.businessId,
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          productId: product.id,
          type: input.type,
          quantity: delta,
          balanceAfter: updated.quantity,
          enteredQuantity: input.enteredQuantity ?? delta.abs(),
          enteredUnitId: input.enteredUnitId ?? product.unitId,
          unitCost: input.unitCost === undefined ? product.lastCost : input.unitCost,
          costGiven: input.unitCost !== undefined && input.unitCost !== null,
          businessDate: input.businessDate,
          sourceType: input.sourceType,
          sourceId: input.sourceId ?? null,
          originId: input.originId ?? null,
          reasonCode: input.reasonCode ?? null,
          note: input.note?.trim() || null,
          createdById: actor.userId ?? null,
          createdByName: actor.name,
        },
        select: { id: true },
      });
      if (product.trackLots) {
        await applyLotMovement(tx, {
          accountId: actor.accountId,
          movementId: row.id,
          type: input.type,
          warehouse,
          productId: product.id,
          delta,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          lot: input.lot,
          lotId: input.lotId,
          lotSourceProductId: input.lotSourceProductId,
          lotShares: input.lotShares,
        });
      }
      posted.push({ id: row.id, warehouseId: warehouse.id, productId: product.id, quantity: delta, balanceAfter: updated.quantity });
      const key = `${warehouse.branchId}|${product.id}`;
      const cur = net.get(key);
      if (cur) cur.delta = cur.delta.add(delta);
      else net.set(key, { branchId: warehouse.branchId, productId: product.id, delta });
    }

    // Kritik seviye: şubenin bütün depolarındaki toplam, bu işlemden önce ve sonra.
    // Eşik şubenin etkin seviyesidir (şubeye özel ezme ?? kart değeri; 0 izlemeyi kapatır).
    const crossings: CriticalCrossing[] = [];
    const falling = [...net.values()].filter((n) => n.delta.isNegative());
    const overrides = falling.length
      ? await loadBranchLevels(tx, { productIds: [...new Set(falling.map((n) => n.productId))], branchIds: [...new Set(falling.map((n) => n.branchId))] })
      : new Map();
    for (const n of falling) {
      const product = productOf.get(n.productId)!;
      const critical = effectiveCritical(overrides, n.branchId, n.productId, product);
      if (!critical) continue;
      const sum = await tx.stockLevel.aggregate({ where: { productId: n.productId, warehouse: { branchId: n.branchId } }, _sum: { quantity: true } });
      const total = sum._sum.quantity ?? ZERO;
      if (crossedBelowCritical(total.sub(n.delta), total, critical)) {
        crossings.push({ branchId: n.branchId, productId: n.productId, productName: product.name, total, critical, unit: product.unit.abbreviation });
      }
    }
    await this.notifyCritical(tx, actor.accountId, crossings);
    await enqueueStockEvents(tx, actor.accountId, posted.flatMap((m) => (m ? [m.id] : [])));
    return { movements: posted, crossings };
  }

  /** Kritik seviyenin altına geçiş bildirimi: şubede hem stok görme hem bildirim izni olanlara. */
  private async notifyCritical(tx: Tx, accountId: string, crossings: CriticalCrossing[]) {
    if (!crossings.length) return;
    const branchIds = [...new Set(crossings.map((c) => c.branchId))];
    const branches = await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, businessId: true } });
    for (const branch of branches) {
      const recipients = await noticeRecipients(tx, accountId, branch, 'STOCK_CRITICAL_NOTIFY');
      for (const c of crossings.filter((x) => x.branchId === branch.id)) {
        const text = (lang: Lang) => criticalStockNotice(lang, { product: c.productName, branch: branch.name, total: formatQty(c.total), critical: formatQty(c.critical), unit: c.unit });
        await this.notifications.notifyLocalized(tx, accountId, {
          kind: 'STOCK_CRITICAL',
          title: (lang) => text(lang).title,
          body: (lang) => text(lang).body,
          entityType: 'STOCK_PRODUCT',
          entityId: c.productId,
          link: `/panel/stok/durum?sube=${branch.id}&kritik=1`,
          branchId: branch.id,
          recipients,
        });
      }
    }
  }
}

/** Hareket türünün Türkçe adı. */
export const movementLabel = (type: string) => MOVEMENT_TYPES[type as MovementType]?.label ?? type;

export { dec };
