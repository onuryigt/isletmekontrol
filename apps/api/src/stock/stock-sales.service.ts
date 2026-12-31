/**
 * Stok 2 (50. aşama): satıştan stok düşümü.
 *
 * İşletme ayarında açıksa, kasadan gelen her fiş reçetelere göre
 * hammaddelere açılır ve şubenin satış deposundan düşülür. Düşüm fiş
 * başına uzlaştırılır: fişin bugünkü içeriğine göre olması gereken tüketim
 * ile o fiş için şimdiye kadar yazılmış satış hareketleri karşılaştırılır
 * ve yalnızca fark yazılır. Böylece aynı fiş yeniden gelse (yeniden
 * aktarım, kasanın tekrar göndermesi), değişse ya da iptal edilse de stok
 * bir kez ve doğru düşülür; içe aktarma geri alınırsa düşüm de geri alınır.
 *
 * Fiş başına bir özet satırı (`stock_sale_syncs`) tutulur: hangi satırın
 * düşüldüğü, hangisinin reçetesiz kaldığı ya da yok sayıldığı.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { businessToday, finBranch, latestToday } from '../finance/finance-common';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { isModuleEnabled } from '../modules/module-state';
import { PosEventsService } from '../pos/events.service';
import { registerSalesHook } from '../sales/sales-hooks';
import { Dec, valueOf, ZERO } from './stock';
import { deductionDelta, RecipeShape, saleContentHash } from './stock-calc';
import { actorName, assertSeesBusiness, dbDay, ensureWasteReasons, iso, requireAny, resolveRange, stockReportDay, todayIn, visibleBranches, workDay } from './stock-common';
import { LedgerActor, MovementInput, StockLedger } from './stock-ledger';
import { lockBusinessProducts, lockProducts, lockRows } from './stock-locks';
import type { RemovedItemPart } from '../sales/normalized';
import { itemsConsumption, loadRecipeData, RecipeData, RecipeRow, toShape } from './stock-recipe-data';
import { branchesNeedingLotSync, lotBlockedShortfall, syncLotBlocks } from './stock-lot-blocks';
import { BackfillDto, SaleSettingsDto, SaleSyncQueryDto } from './stock2.dto';
import { USAGE_DEVIATION_DEFAULT } from './stock-reports.service';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';

const SALE_ACTOR_NAME = 'Satıştan düşüm';
const CHUNK = 400;
const MAX_BACKFILL_DAYS = 92;
const MAX_BACKFILL_SALES = 20_000;

export type SaleLineStatus = 'DEDUCTED' | 'OPTION' | 'NO_RECIPE' | 'IGNORED' | 'INSUFFICIENT' | 'SKIPPED';
export type SaleSyncStatus = 'DEDUCTED' | 'PARTIAL' | 'NO_RECIPE' | 'SKIPPED' | 'REVERSED';

interface SyncLine {
  name: string;
  key: string | null;
  quantity: number;
  status: SaleLineStatus;
  recipeId?: string;
}

interface SettingsRow {
  businessId: string;
  saleDeduction: boolean;
  allowNegative: boolean;
  restockReturns: boolean;
  deductSince: Date | null;
  costMethod: string;
  costByBranch: boolean;
}

interface SaleRow {
  id: string;
  businessId: string;
  branchId: string;
  businessDate: Date | null;
  soldAt: Date;
  receiptNo: string | null;
  status: string;
  type: string;
  items: { name: string; productKey: string | null; quantity: Dec; treat: boolean; portionMilli?: number | null }[];
  /** POS-4: zayi olarak çıkarılan kalemler (satış ekranı); reçeteyle zayi hareketi olur. */
  removedItems?: { name: string; productKey: string | null; quantity: Dec; portionMilli?: number | null; parts?: unknown; reason?: string | null; note?: string | null; removedByName?: string | null }[];
  /** POS-4b: satış ekranı fişinde adisyon kimliği (dış kimlik) ve kaynak türü. */
  externalId?: string;
  source?: { kind: string };
}

/** POS-4: satış ekranındaki zayinin stok hareketlerinin kaynak türü. */
const WASTE_SOURCE = 'SALE_WASTE';

/** Zayi edilen kalemin reçeteyle düşülecek satırları: menünün bileşenleri ve ekler, yoksa kalemin kendisi. */
function wasteItems(r: NonNullable<SaleRow['removedItems']>[number]): SaleRow['items'] {
  const parts = Array.isArray(r.parts) ? (r.parts as RemovedItemPart[]) : [{ name: r.name, productKey: r.productKey, quantity: r.quantity, portionMilli: r.portionMilli }];
  return parts.map((p) => ({ name: p.name, productKey: p.productKey, quantity: new Prisma.Decimal(p.quantity), portionMilli: p.portionMilli ?? null, treat: false }));
}

/** İçerik özeti: zayisiz fişte eski özetle aynı (var olan uzlaştırmalar yeniden yapılmaz). */
function contentHash(s: SaleRow): string {
  const base = saleContentHash(s);
  if (!s.removedItems?.length) return base;
  const rowOf = (i: SaleRow['items'][number]) => `${i.productKey ?? ''}|${i.quantity.toFixed(3)}${i.portionMilli ? `|${i.portionMilli}` : ''}`;
  const waste = s.removedItems.map((i) => (i.parts ? [i.productKey, ...wasteItems(i).map(rowOf)].join('+') : rowOf({ ...i, treat: false }))).sort();
  return saleContentHash({ ...s, items: [...s.items, ...waste.map((w) => ({ name: 'zayi', productKey: `zayi:${w}`, quantity: ZERO, treat: false }))] });
}

export interface SyncResult {
  processed: number;
  changed: number;
  deducted: number;
  partial: number;
  noRecipe: number;
  reversed: number;
}

const emptyResult = (): SyncResult => ({ processed: 0, changed: 0, deducted: 0, partial: 0, noRecipe: 0, reversed: 0 });

@Injectable()
export class StockSalesService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;

  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  onModuleInit() {
    this.unregister = registerSalesHook({
      afterWrite: (tx, accountId, saleIds) => this.onSalesWritten(tx, accountId, saleIds),
      beforeDelete: (tx, accountId, saleIds) => this.onSalesDeleted(tx, accountId, saleIds),
    });
  }

  onModuleDestroy() {
    this.unregister?.();
  }

  // -------------------------------------------------------------------------
  // Satış eklentisi
  // -------------------------------------------------------------------------

  /** Satış yazımının ardından: ayarı açık işletmelerin fişlerini uzlaştırır. */
  async onSalesWritten(tx: Tx, accountId: string, saleIds: string[]) {
    const settings = await tx.stockSettings.findMany({ where: { saleDeduction: true } });
    if (!settings.length) return;
    if (!(await isModuleEnabled(tx, 'STOCK'))) return;
    const settingOf = new Map(settings.map((s) => [s.businessId, s]));
    await lockRows(tx, 'sales', saleIds);
    // Birden çok parçada her parça kendi ürünlerini kilitlerdi; sıra bozulmasın diye kartlar baştan kilitlenir.
    if (saleIds.length > CHUNK) {
      const businesses = await tx.sale.groupBy({ by: ['businessId'], where: { id: { in: saleIds }, businessId: { in: [...settingOf.keys()] } } });
      await lockBusinessProducts(tx, businesses.map((b) => b.businessId));
    }
    for (let i = 0; i < saleIds.length; i += CHUNK) {
      const sales = await this.loadSales(tx, { id: { in: saleIds.slice(i, i + CHUNK) }, businessId: { in: [...settingOf.keys()] } });
      const synced = new Set((await tx.stockSaleSync.findMany({ where: { saleId: { in: sales.map((s) => s.id) } }, select: { saleId: true } })).map((s) => s.saleId));
      // Ayar açılmadan önceki günlerin fişleri, geriye dönük düşüm yapılmadıysa düşülmez.
      const due = sales.filter((s) => {
        const since = settingOf.get(s.businessId)!.deductSince;
        return synced.has(s.id) || !since || (s.businessDate ?? s.soldAt).getTime() >= since.getTime();
      });
      await this.syncSales(tx, accountId, due, settingOf, { force: false });
    }
  }

  /** İçe aktarma geri alınırken: silinecek fişlerin düşümü geri yazılır. */
  async onSalesDeleted(tx: Tx, accountId: string, saleIds: string[]) {
    await lockRows(tx, 'sales', saleIds);
    // POS-4b: satış ekranı zayisinin stok zayi kayıtları satış kaydıyla birlikte kalkar.
    await tx.stockWaste.deleteMany({ where: { saleId: { in: saleIds } } });
    const rows = await tx.stockSaleSync.findMany({ where: { saleId: { in: saleIds } }, select: { saleId: true } });
    if (!rows.length) return;
    await this.reverseSales(tx, accountId, rows.map((r) => r.saleId), 'Satış silindi');
    await tx.stockSaleSync.deleteMany({ where: { saleId: { in: rows.map((r) => r.saleId) } } });
  }

  private async loadSales(tx: Tx, where: Prisma.SaleWhereInput): Promise<SaleRow[]> {
    return tx.sale.findMany({
      where,
      select: {
        id: true,
        businessId: true,
        branchId: true,
        businessDate: true,
        soldAt: true,
        receiptNo: true,
        status: true,
        type: true,
        items: { select: { name: true, productKey: true, quantity: true, treat: true, portionMilli: true }, orderBy: { lineNo: 'asc' } },
        removedItems: { where: { waste: true }, select: { name: true, productKey: true, quantity: true, portionMilli: true, parts: true, reason: true, note: true, removedByName: true } },
        externalId: true,
        source: { select: { kind: true } },
      },
      orderBy: { soldAt: 'asc' },
    });
  }

  /** Fişin şimdiye kadar yazılmış satış (ya da zayi) hareketleri: depo|kart → işaretli toplam. */
  private async postedOf(tx: Tx, saleIds: string[], sourceType = 'SALE') {
    const rows = saleIds.length
      ? await tx.stockMovement.groupBy({ by: ['sourceId', 'warehouseId', 'productId'], where: { sourceType, sourceId: { in: saleIds } }, _sum: { quantity: true } })
      : [];
    const out = new Map<string, Map<string, Dec>>();
    for (const r of rows) {
      const m = out.get(r.sourceId!) ?? new Map<string, Dec>();
      const q = r._sum.quantity ?? ZERO;
      if (!q.isZero()) m.set(`${r.warehouseId}|${r.productId}`, q);
      out.set(r.sourceId!, m);
    }
    return out;
  }

  /** Bütün satış hareketlerini ters çevirir (fiş silindi). */
  private async reverseSales(tx: Tx, accountId: string, saleIds: string[], note: string) {
    const posted = await this.postedOf(tx, saleIds);
    const syncs = await tx.stockSaleSync.findMany({ where: { saleId: { in: saleIds } }, select: { saleId: true, businessDate: true } });
    const dayOf = new Map(syncs.map((s) => [s.saleId, s.businessDate]));
    const wastes = await this.postedOf(tx, saleIds, WASTE_SOURCE);
    // Düşüm kaydı olmayan fişin geri alımı deponun şubesinin süren iş gününe yazılır.
    const today = await this.warehouseToday(tx, [...posted, ...wastes].flatMap(([, m]) => [...m.keys()].map((k) => k.split('|')[0])));
    const inputs: MovementInput[] = [];
    for (const [saleId, m] of posted)
      for (const [k, q] of m) {
        const [warehouseId, productId] = k.split('|');
        inputs.push({ warehouseId, productId, type: q.isNegative() ? 'SALE_REVERSAL' : 'SALE', quantity: q.neg(), businessDate: dayOf.get(saleId) ?? today.get(warehouseId)!, sourceType: 'SALE', sourceId: saleId, note });
      }
    // POS-4: satış ekranı zayisi de geri alınır.
    for (const [saleId, m] of wastes)
      for (const [k, q] of m) {
        const [warehouseId, productId] = k.split('|');
        inputs.push({ warehouseId, productId, type: q.isNegative() ? 'WASTE_REVERSAL' : 'WASTE', quantity: q.neg(), businessDate: dayOf.get(saleId) ?? today.get(warehouseId)!, sourceType: WASTE_SOURCE, sourceId: saleId, note });
      }
    if (inputs.length) await this.ledger.post(tx, { accountId, userId: null, name: SALE_ACTOR_NAME }, inputs, { allowNegative: true });
    return inputs.length;
  }

  private async warehouseToday(tx: Tx, warehouseIds: string[]) {
    const rows = await tx.stockWarehouse.findMany({ where: { id: { in: [...new Set(warehouseIds)] } }, select: { id: true, branchId: true } });
    const now = new Date();
    const out = new Map<string, Date>();
    for (const w of rows) out.set(w.id, dbDay(businessToday(await finBranch(tx, w.branchId), now)));
    return out;
  }

  private async salesWarehouses(tx: Tx, branchIds: string[]) {
    if (!branchIds.length) return new Map<string, string>();
    // Deposu olmayan şubeye "Ana Depo" açılır (49. aşamadaki gibi).
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "stock_warehouses" ("id", "account_id", "business_id", "branch_id", "name", "is_sales", "sort_order", "updated_at")
      SELECT gen_random_uuid(), b."account_id", b."business_id", b."id", 'Ana Depo', true, 0, now()
      FROM "branches" b
      WHERE b."id" IN (${Prisma.join(branchIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND b."archived_at" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "stock_warehouses" w WHERE w."branch_id" = b."id")
      ON CONFLICT ("branch_id") WHERE "is_sales" AND "archived_at" IS NULL DO NOTHING`);
    const rows = await tx.stockWarehouse.findMany({ where: { branchId: { in: branchIds }, isSales: true, archivedAt: null }, select: { id: true, branchId: true } });
    return new Map(rows.map((r) => [r.branchId, r.id]));
  }

  /** Fişin hedef tüketimi (kart → stok birimiyle miktar) ve satır durumları. */
  private target(sale: SaleRow, setting: SettingsRow, data: RecipeData): { consumption: Map<string, Dec>; lines: SyncLine[]; status: SaleSyncStatus | null } {
    const lines: SyncLine[] = [];
    if (sale.status === 'CANCELLED') return { consumption: new Map(), lines: [], status: 'REVERSED' };
    const isReturn = sale.type === 'RETURN';
    // Kasadaki iadede kararı kasiyer verir (stoğa alınmayan kalem 0 adet yazılır); ayar dışarıdan gelen iadelerindir.
    const restock = sale.source?.kind === 'POS' ? sale.items.some((i) => !i.quantity.isZero()) : setting.restockReturns;
    if (isReturn && !restock) {
      return { consumption: new Map(), lines: sale.items.map((i) => ({ name: i.name, key: i.productKey, quantity: Number(i.quantity), status: 'SKIPPED' })), status: 'SKIPPED' };
    }
    // Reçeteye göre tüketim (POS ikram maliyetiyle ortak: `itemsConsumption`).
    const { out, statuses } = itemsConsumption(sale.items, data, (r) => this.shape(r));
    sale.items.forEach((item, i) => {
      const s = statuses[i];
      lines.push({ name: item.name, key: item.productKey, quantity: Number(item.quantity), status: s.status, ...(s.recipeId ? { recipeId: s.recipeId } : {}) });
    });
    let consumption = out.rounded();
    if (isReturn) consumption = new Map([...consumption].map(([k, v]) => [k, v.neg()]));
    const matched = lines.some((l) => l.status === 'DEDUCTED' || l.status === 'OPTION');
    const missing = lines.some((l) => l.status === 'NO_RECIPE');
    return { consumption, lines, status: !matched ? (missing ? 'NO_RECIPE' : 'SKIPPED') : missing ? 'PARTIAL' : 'DEDUCTED' };
  }

  private wasteOf(sale: SaleRow, item: NonNullable<SaleRow['removedItems']>[number], setting: SettingsRow, data: RecipeData) {
    return this.target({ ...sale, status: 'COMPLETED', type: 'SALE', items: wasteItems(item) }, setting, data);
  }

  /** Fişin bütün zayisi. Kalem kalem hesaplanır: bir kalemin seçimi öbürünün reçetesine karışmaz, toplam zayi belgeleriyle aynıdır. */
  private wasteTarget(sale: SaleRow, setting: SettingsRow, data: RecipeData) {
    const consumption = new Map<string, Dec>();
    const lines: SyncLine[] = [];
    for (const item of sale.removedItems ?? []) {
      const t = this.wasteOf(sale, item, setting, data);
      for (const [id, q] of t.consumption) consumption.set(id, (consumption.get(id) ?? ZERO).add(q));
      lines.push(...t.lines);
    }
    return { consumption, lines };
  }

  /**
   * POS-4b: satış ekranında zayi edilen kalemlerin stok zayi kayıtları
   * (kalem × hammadde; adisyon, adisyon no, neden ve maliyetle). Stok hareketi
   * fişin zayi uzlaştırmasıyla (`SALE_WASTE`) yazılır; bu kayıtlar onun
   * belgesidir: fiş her uzlaştırıldığında yeniden kurulur, stoktan iptal
   * edilmez (zayi adisyondan geri alınır).
   */
  private async posWasteRecords(tx: Tx, accountId: string, sale: SaleRow, warehouseId: string | null, day: Date, setting: SettingsRow, data: RecipeData) {
    await tx.stockWaste.deleteMany({ where: { saleId: sale.id } });
    if (!warehouseId || !sale.removedItems?.length) return;
    let reasons = await tx.stockWasteReason.findMany({ where: { businessId: sale.businessId }, select: { id: true, name: true, systemKey: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    if (!reasons.length) {
      await ensureWasteReasons(tx, accountId, sale.businessId);
      reasons = await tx.stockWasteReason.findMany({ where: { businessId: sale.businessId }, select: { id: true, name: true, systemKey: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    }
    if (!reasons.length) return;
    const fold = (s: string) => s.toLocaleLowerCase('tr-TR');
    // Satış ekranı zayi sebebini stok nedenleri listesinden seçer (aynı liste); bulunamazsa "Diğer".
    const fallback = reasons.find((r) => r.systemKey === 'OTHER' && !r.archivedAt) ?? reasons.find((r) => !r.archivedAt) ?? reasons[0];
    const reasonOf = (name: string | null | undefined) => (name ? (reasons.find((r) => !r.archivedAt && fold(r.name) === fold(name)) ?? reasons.find((r) => fold(r.name) === fold(name))) : undefined) ?? fallback;
    const ticketNo = sale.receiptNo && /^\d+$/.test(sale.receiptNo) ? Number(sale.receiptNo) : null;
    const rows: Prisma.StockWasteCreateManyInput[] = [];
    for (const item of sale.removedItems) {
      for (const [productId, q] of this.wasteOf(sale, item, setting, data).consumption) {
        const card = data.products.get(productId);
        if (!card || q.isZero()) continue;
        rows.push({
          accountId,
          businessId: sale.businessId,
          branchId: sale.branchId,
          warehouseId,
          productId,
          reasonId: reasonOf(item.reason).id,
          wasteDate: day,
          quantity: q,
          unitId: card.unitId,
          baseQuantity: q,
          costAmount: valueOf(q, card.lastCost),
          note: [ticketNo ? `Adisyon #${ticketNo}` : 'Satış ekranı', item.name, item.note].filter(Boolean).join(' · ').slice(0, 300),
          posTicketId: sale.externalId ?? null,
          posTicketNumber: ticketNo,
          saleId: sale.id,
          createdByName: item.removedByName ?? SALE_ACTOR_NAME,
        });
      }
    }
    if (rows.length) await tx.stockWaste.createMany({ data: rows });
  }

  private shapes = new WeakMap<RecipeRow, RecipeShape>();

  private shape(r: RecipeRow): RecipeShape {
    let s = this.shapes.get(r);
    if (!s) this.shapes.set(r, (s = toShape(r)));
    return s;
  }

  /**
   * Fişleri uzlaştırır. `force`: içerik değişmemiş olsa da yeniden hesapla
   * (reçete sonradan yazıldıysa ya da değiştiyse geriye dönük düşüm).
   */
  async syncSales(tx: Tx, accountId: string, sales: SaleRow[], settingOf: Map<string, SettingsRow>, opts: { force: boolean }): Promise<SyncResult> {
    const result = emptyResult();
    if (!sales.length) return result;
    const existing = await tx.stockSaleSync.findMany({ where: { saleId: { in: sales.map((s) => s.id) } }, select: { saleId: true, contentHash: true, insufficientCount: true } });
    const existingOf = new Map(existing.map((e) => [e.saleId, e]));
    const work = sales.filter((s) => {
      const e = existingOf.get(s.id);
      return opts.force || !e || e.insufficientCount > 0 || e.contentHash !== contentHash(s);
    });
    result.processed = sales.length;
    if (!work.length) return result;
    const dataOf = new Map<string, RecipeData>();
    for (const b of new Set(work.map((s) => s.businessId))) dataOf.set(b, await loadRecipeData(tx, b));
    const warehouseOf = await this.salesWarehouses(tx, [...new Set(work.map((s) => s.branchId))]);
    const posted = await this.postedOf(tx, work.map((s) => s.id));
    const postedWaste = await this.postedOf(tx, work.map((s) => s.id), WASTE_SOURCE);
    const actor: LedgerActor = { accountId, userId: null, name: SALE_ACTOR_NAME };
    // Parti engeli: düşümün dokunduğu satış deposu × ürünler.
    const touched = new Map<string, Set<string>>();
    const plans = work.map((sale) => {
      const setting = settingOf.get(sale.businessId)!;
      const data = dataOf.get(sale.businessId)!;
      return { sale, setting, data, waste: this.wasteTarget(sale, setting, data), t: this.target(sale, setting, data) };
    });
    // Fişler arka arkaya yazılır: bütün ürünler baştan, sırayla kilitlenir.
    await lockProducts(tx, [
      ...plans.flatMap((p) => [...p.t.consumption.keys(), ...p.waste.consumption.keys()]),
      ...[...posted.values(), ...postedWaste.values()].flatMap((m) => [...m.keys()].map((k) => k.split('|')[1])),
    ]);

    for (const { sale, setting, data, waste, t } of plans) {
      const warehouseId = warehouseOf.get(sale.branchId) ?? null;
      const day = sale.businessDate ?? dbDay(iso(sale.soldAt));
      const have = posted.get(sale.id) ?? new Map<string, Dec>();
      const inputs: MovementInput[] = [];
      // Başka depoya yazılmış eski hareketler (satış deposu değiştiyse) tamamen geri alınır.
      const here = new Map<string, Dec>();
      for (const [k, q] of have) {
        const [wh, productId] = k.split('|');
        if (wh === warehouseId) here.set(productId, q);
        else inputs.push({ warehouseId: wh, productId, type: q.isNegative() ? 'SALE_REVERSAL' : 'SALE', quantity: q.neg(), businessDate: day, sourceType: 'SALE', sourceId: sale.id, note: sale.receiptNo ? `Fiş ${sale.receiptNo}` : null });
      }
      let insufficient = 0;
      if (warehouseId) {
        const delta = deductionDelta(t.consumption, here);
        const seen = touched.get(warehouseId) ?? new Set<string>();
        for (const [productId, q] of delta) if (!q.isZero()) seen.add(productId);
        touched.set(warehouseId, seen);
        const outgoing = [...delta].filter(([, q]) => q.isNegative());
        const levels = !setting.allowNegative && outgoing.length ? await tx.stockLevel.findMany({ where: { warehouseId, productId: { in: outgoing.map(([p]) => p) } }, select: { productId: true, quantity: true } }) : [];
        const levelOf = new Map(levels.map((l) => [l.productId, l.quantity]));
        const short = new Set<string>();
        for (const [productId, q] of delta) {
          if (q.isNegative() && !setting.allowNegative && (levelOf.get(productId) ?? ZERO).add(q).isNegative()) {
            short.add(productId);
            continue;
          }
          inputs.push({ warehouseId, productId, type: q.isNegative() ? 'SALE' : 'SALE_REVERSAL', quantity: q, businessDate: day, sourceType: 'SALE', sourceId: sale.id, note: sale.receiptNo ? `Fiş ${sale.receiptNo}` : null });
        }
        insufficient = short.size;
        // Geri çağrılan / karantinadaki parti düşülünce kullanılabilir stoğu yetmeyen hammadde (düşüm engelli partiden yapılmaz).
        const lotBlocked = (await lotBlockedShortfall(tx, warehouseId, outgoing.filter(([p]) => !short.has(p)))).map((id) => data.products.get(id)?.name ?? '').filter(Boolean);
        if (lotBlocked.length) t.lines.push({ name: `Parti engeli, kullanılabilir stok yetmedi: ${lotBlocked.join(', ')}`.slice(0, 200), key: null, quantity: 0, status: 'INSUFFICIENT' });
        if (short.size) {
          // Stoğu yetmeyen kartı kullanan satırlar "stok yetersiz" olarak işaretlenir.
          const names = [...short].map((id) => data.products.get(id)?.name ?? '').filter(Boolean);
          for (const l of t.lines) if (l.status === 'DEDUCTED' || l.status === 'OPTION') l.status = 'INSUFFICIENT';
          if (t.status === 'DEDUCTED') t.status = 'PARTIAL';
          t.lines.push({ name: `Stok yetersiz: ${names.join(', ')}`.slice(0, 200), key: null, quantity: 0, status: 'INSUFFICIENT' });
        }
      }
      // POS-4: satış ekranında zayi edilen kalemler reçeteyle "zayi" hareketi olur (adisyon iptal edilse de zayi kalır).
      const wasteHave = postedWaste.get(sale.id) ?? new Map<string, Dec>();
      const wasteHere = new Map<string, Dec>();
      for (const [k, q] of wasteHave) {
        const [wh, productId] = k.split('|');
        if (wh === warehouseId) wasteHere.set(productId, q);
        else inputs.push({ warehouseId: wh, productId, type: q.isNegative() ? 'WASTE_REVERSAL' : 'WASTE', quantity: q.neg(), businessDate: day, sourceType: WASTE_SOURCE, sourceId: sale.id, note: null });
      }
      if (warehouseId) {
        for (const [productId, q] of deductionDelta(waste.consumption, wasteHere)) {
          inputs.push({ warehouseId, productId, type: q.isNegative() ? 'WASTE' : 'WASTE_REVERSAL', quantity: q, businessDate: day, sourceType: WASTE_SOURCE, sourceId: sale.id, note: sale.receiptNo ? `Satış ekranı zayisi, fiş ${sale.receiptNo}` : 'Satış ekranı zayisi' });
        }
        for (const l of waste.lines) t.lines.push({ ...l, name: `Zayi: ${l.name}`.slice(0, 200) });
      }
      // POS-4b: satış ekranı zayisi stok "Zayi" listesinde adisyon numarası ve seçilen nedenle görünür.
      if (sale.source?.kind === 'POS') await this.posWasteRecords(tx, accountId, sale, warehouseId, day, setting, data);
      if (inputs.length) await this.ledger.post(tx, actor, inputs, { allowNegative: true });
      const status: SaleSyncStatus = !warehouseId ? 'SKIPPED' : (t.status ?? 'SKIPPED');
      const row = {
        businessId: sale.businessId,
        branchId: sale.branchId,
        warehouseId,
        businessDate: day,
        receiptNo: sale.receiptNo,
        status,
        contentHash: contentHash(sale),
        lines: t.lines as unknown as Prisma.InputJsonValue,
        missingCount: t.lines.filter((l) => l.status === 'NO_RECIPE').length,
        insufficientCount: insufficient,
        syncedAt: new Date(),
      };
      await tx.stockSaleSync.upsert({ where: { saleId: sale.id }, create: { accountId, saleId: sale.id, ...row }, update: row });
      if (inputs.length) result.changed++;
      if (status === 'DEDUCTED') result.deducted++;
      if (status === 'PARTIAL') result.partial++;
      if (status === 'NO_RECIPE') result.noRecipe++;
      if (status === 'REVERSED') result.reversed++;
    }
    // Düşüm engelli parti dışında kullanılabilir stoğu bitirdiyse ürün satış ekranında "tükendi" olur (ya da iade açar).
    const syncBranches = await branchesNeedingLotSync(tx, touched);
    if (syncBranches.length) {
      const blocks = await syncLotBlocks(tx, accountId, { branchIds: syncBranches });
      if (blocks.changedBranchIds.length) onCommit(() => this.events?.publish(blocks.changedBranchIds, { type: 'menu' }));
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Ayarlar
  // -------------------------------------------------------------------------

  private settingsView(s: Partial<SettingsRow> & { updatedByName?: string | null; updatedAt?: Date } | null) {
    return {
      saleDeduction: s?.saleDeduction ?? false,
      allowNegative: s?.allowNegative ?? true,
      restockReturns: s?.restockReturns ?? false,
      deductSince: s?.deductSince ? iso(s.deductSince) : null,
      recountAmount: (s as { recountAmount?: number | null } | null)?.recountAmount ?? null,
      usageDeviationAlert: s ? ((s as { usageDeviationAlert?: number | null }).usageDeviationAlert ?? null) : USAGE_DEVIATION_DEFAULT,
      costMethod: s?.costMethod ?? 'LAST',
      costByBranch: s?.costByBranch ?? false,
      updatedByName: s?.updatedByName ?? null,
      updatedAt: s?.updatedAt ?? null,
    };
  }

  settings(access: Access, businessId: string) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, businessId, ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ADJUST']);
      const s = await tx.stockSettings.findUnique({ where: { businessId } });
      return { ...this.settingsView(s), canManage: access.coversBusiness('STOCK_MANAGE', businessId) };
    });
  }

  saveSettings(access: Access, dto: SaleSettingsDto) {
    return this.db.run(access, async (tx) => {
      if (!access.coversBusiness('STOCK_MANAGE', dto.businessId)) {
        requireAny(access, ['STOCK_MANAGE']);
        await assertSeesBusiness(tx, access, dto.businessId, ['STOCK_MANAGE']);
        throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan yetki ister.');
      }
      const biz = await tx.business.findUnique({ where: { id: dto.businessId }, select: { timezone: true } });
      if (!biz) throw new NotFoundException('İşletme bulunamadı.');
      const before = await tx.stockSettings.findUnique({ where: { businessId: dto.businessId } });
      const today = todayIn(biz.timezone);
      let since = dto.deductSince === undefined ? (before?.deductSince ? iso(before.deductSince) : null) : dto.deductSince;
      // Gece yarısından sonra açılırsa süren iş gününün kalan satışları da düşsün: başlangıç, en geride kalan şubenin iş günüdür.
      if (dto.saleDeduction && !since) since = (await visibleBranches(tx, access, ['STOCK_MANAGE'], { businessId: dto.businessId })).map((b) => workDay(b)).sort()[0] ?? today;
      if (since && since > today) throw new BadRequestException('Başlangıç tarihi gelecekte olamaz.');
      const name = await actorName(tx, access);
      const data = {
        saleDeduction: dto.saleDeduction,
        allowNegative: dto.allowNegative,
        restockReturns: dto.restockReturns,
        deductSince: since ? dbDay(since) : null,
        recountAmount: dto.recountAmount === undefined ? (before?.recountAmount ?? null) : dto.recountAmount,
        usageDeviationAlert: dto.usageDeviationAlert === undefined ? (before ? before.usageDeviationAlert : USAGE_DEVIATION_DEFAULT) : dto.usageDeviationAlert,
        costMethod: dto.costMethod ?? before?.costMethod ?? 'LAST',
        costByBranch: dto.costByBranch ?? before?.costByBranch ?? false,
        updatedById: access.userId,
        updatedByName: name,
      };
      const s = await tx.stockSettings.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, ...data }, update: data });
      await audit(tx, access, {
        action: 'stock.sale_settings_saved',
        entityType: 'BUSINESS',
        entityId: dto.businessId,
        meta: { saleDeduction: dto.saleDeduction, allowNegative: dto.allowNegative, restockReturns: dto.restockReturns, deductSince: since, costMethod: data.costMethod, costByBranch: data.costByBranch, before: before ? this.settingsView(before) : null },
      });
      return { ...this.settingsView(s), canManage: true };
    });
  }

  // -------------------------------------------------------------------------
  // Liste ve geriye dönük düşüm
  // -------------------------------------------------------------------------

  list(access: Access, q: SaleSyncQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_ADJUST']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_ADJUST'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const range = resolveRange(q.from, q.to, stockReportDay(branches), 7, 366);
      const text = q.q?.trim();
      const where: Prisma.StockSaleSyncWhereInput = {
        branchId: { in: branches.map((b) => b.id) },
        businessDate: { gte: range.from, lte: range.to },
        ...(q.status ? { status: q.status } : {}),
        ...(text ? trContains('receiptNo', text) : {}),
      };
      const page = q.page ?? 1;
      const [rows, count, grouped, all] = await Promise.all([
        tx.stockSaleSync.findMany({ where, orderBy: [{ businessDate: 'desc' }, { syncedAt: 'desc' }], skip: (page - 1) * 100, take: 100 }),
        tx.stockSaleSync.count({ where }),
        tx.stockSaleSync.groupBy({ by: ['status'], where: { ...where, status: undefined }, _count: { _all: true } }),
        tx.stockSaleSync.findMany({ where: { ...where, missingCount: { gt: 0 } }, select: { lines: true }, take: 5000 }),
      ]);
      // Reçetesiz satılan ürünler (en çok satılan üstte).
      const missing = new Map<string, { key: string; name: string; quantity: number; receipts: number }>();
      for (const r of all)
        for (const l of r.lines as unknown as SyncLine[]) {
          if (l.status !== 'NO_RECIPE' || !l.key) continue;
          const m = missing.get(l.key) ?? { key: l.key, name: l.name, quantity: 0, receipts: 0 };
          m.quantity += l.quantity;
          m.receipts++;
          missing.set(l.key, m);
        }
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const byStatus = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize: 100,
        count,
        items: rows.map((r) => ({
          id: r.id,
          saleId: r.saleId,
          businessDate: iso(r.businessDate),
          branchId: r.branchId,
          branchName: branchOf.get(r.branchId)?.name ?? '',
          receiptNo: r.receiptNo,
          status: r.status,
          missingCount: r.missingCount,
          insufficientCount: r.insufficientCount,
          lines: r.lines as unknown as SyncLine[],
          syncedAt: r.syncedAt,
        })),
        total: { byStatus, receipts: Object.values(byStatus).reduce((a, b) => a + b, 0) },
        missing: [...missing.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 100),
        canBackfill: branches.some((b) => access.coversBranch('STOCK_ADJUST', b)),
      };
    });
  }

  /**
   * Geriye dönük düşüm: aralıktaki fişleri yeniden uzlaştırır (önizleme
   * hiçbir şey yazmaz). Silinmiş fişlerin kalan düşümleri de geri alınır.
   */
  backfill(access: Access, dto: BackfillDto) {
    requireAny(access, ['STOCK_ADJUST']);
    return this.db.run(
      access,
      async (tx) => {
        const branches = await visibleBranches(tx, access, ['STOCK_ADJUST'], { businessId: dto.businessId, branchId: dto.branchId });
        if (!branches.length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
        if (!(await isModuleEnabled(tx, 'STOCK'))) throw new ForbiddenException('Stok modülü kapalı.');
        const setting = await tx.stockSettings.findUnique({ where: { businessId: dto.businessId } });
        if (!setting?.saleDeduction) throw new BadRequestException('Önce satıştan stok düşümünü açın.');
        const branchIds = branches.map((b) => b.id);
        const today = latestToday(await Promise.all(branchIds.map((id) => finBranch(tx, id))), new Date());
        const range = resolveRange(dto.from, dto.to, today, 1, MAX_BACKFILL_DAYS);
        const where: Prisma.SaleWhereInput = { businessId: dto.businessId, branchId: { in: branchIds }, businessDate: { gte: range.from, lte: range.to } };
        const count = await tx.sale.count({ where });
        if (count > MAX_BACKFILL_SALES) throw new BadRequestException(tmsg('Aralıkta {count} fiş var; en çok {sayi} fiş bir seferde işlenir. Aralığı daraltın.', { count, sayi: MAX_BACKFILL_SALES }));
        const syncedIds = await tx.stockSaleSync.findMany({ where: { branchId: { in: branchIds }, businessDate: { gte: range.from, lte: range.to } }, select: { saleId: true } });
        const saleIdRows = await tx.sale.findMany({ where, select: { id: true } });
        const live = new Set(saleIdRows.map((s) => s.id));
        // Gün kesimi değişince fişin günü kayabilir: aralık dışına çıkmış ama duran fiş silinmiş sayılmaz.
        const outside = syncedIds.map((s) => s.saleId).filter((id) => !live.has(id));
        const kept = new Set<string>();
        for (let i = 0; i < outside.length; i += CHUNK)
          for (const s of await tx.sale.findMany({ where: { id: { in: outside.slice(i, i + CHUNK) } }, select: { id: true } })) kept.add(s.id);
        const orphans = outside.filter((id) => !kept.has(id));
        // Aralığa kaymış fişin düşümü eski gününde yazılıdır; o da yapılmış sayılır.
        const syncedSet = new Set(syncedIds.map((s) => s.saleId));
        const unseen = saleIdRows.map((s) => s.id).filter((id) => !syncedSet.has(id));
        let already = syncedIds.length - outside.length;
        for (let i = 0; i < unseen.length; i += CHUNK) already += await tx.stockSaleSync.count({ where: { saleId: { in: unseen.slice(i, i + CHUNK) } } });
        if (dto.dryRun) {
          return { dryRun: true, from: range.fromDay, to: range.toDay, saleCount: count, syncedCount: already, pendingCount: count - already, orphanCount: orphans.length, result: null };
        }
        const settingOf = new Map([[dto.businessId, setting]]);
        const result = emptyResult();
        const ids = [...live].sort();
        // Fişler ve kartlar baştan kilitlenir: aynı aralığa gelen ikinci düşüm yazılanı görür.
        await lockRows(tx, 'sales', ids);
        await lockBusinessProducts(tx, [dto.businessId]);
        for (let i = 0; i < ids.length; i += CHUNK) {
          const sales = await this.loadSales(tx, { id: { in: ids.slice(i, i + CHUNK) } });
          const r = await this.syncSales(tx, access.accountId, sales, settingOf, { force: !!dto.recompute });
          for (const k of Object.keys(result) as (keyof SyncResult)[]) result[k] += r[k];
        }
        if (orphans.length) {
          await this.reverseSales(tx, access.accountId, orphans, 'Satış silindi');
          await tx.stockSaleSync.deleteMany({ where: { saleId: { in: orphans } } });
        }
        await audit(tx, access, {
          action: 'stock.sale_backfill',
          entityType: 'BUSINESS',
          entityId: dto.businessId,
          meta: { from: range.fromDay, to: range.toDay, branchIds, recompute: !!dto.recompute, ...result, orphans: orphans.length, by: await actorName(tx, access) },
        });
        return { dryRun: false, from: range.fromDay, to: range.toDay, saleCount: count, syncedCount: already, pendingCount: count - already, orphanCount: orphans.length, result };
      },
      { timeoutMs: 120_000 },
    );
  }
}
