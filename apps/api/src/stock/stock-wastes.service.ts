import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { detectImage, maxPhotoBytes } from '../workforce/task-photo-storage';
import { seesCost } from './cost-access';
import { convertQuantity, dec, valueOf } from './stock';
import { actorName, coveredBranch, coveredWarehouse, documentDay, ensureWasteReasons, iso, requireAny, resolveRange, stockReportDay, StockBranch, unitMap, unitView, visibleBranches } from './stock-common';
import { unitsFor } from './stock-entries.service';
import { StockLedger } from './stock-ledger';
import { lockRows } from './stock-locks';
import { StockPhotoStorage } from './stock-photo-storage';
import { ExportFile, exportFile } from './stock-products.service';
import { findRepeat, refuseReused, rememberRequest, wasteKey } from './stock-repeat';
import { CancelDto, CreateWastesDto, WasteQueryDto } from './stock.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';
import { previousRange } from '../network/network.logic';
import { wasteWeekdays, WEEKS, WINDOW_DAYS } from './waste-weekdays';
import { type WasteWhyRow, wasteWhy } from './waste-why';

const PAGE_SIZE = 100;
const EXPORT_LIMIT = 20_000;
const WASTE_READERS = ['STOCK_VIEW', 'STOCK_WASTE'] as const;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

export interface UploadedPhoto {
  buffer: Buffer;
  size: number;
}

const WASTE_INCLUDE = {
  product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } },
  unit: { select: { abbreviation: true } },
  reason: { select: { name: true } },
  warehouse: { select: { name: true } },
} satisfies Prisma.StockWasteInclude;
type WasteRow = Prisma.StockWasteGetPayload<{ include: typeof WASTE_INCLUDE }>;

/** Atık / zayi: stoktan düşer, nedeni kayıtlıdır, iptal edilirse ters hareket yazılır. */
@Injectable()
export class StockWastesService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly photos: StockPhotoStorage,
  ) {}

  /**
   * Bir ya da birkaç zayi satırını birlikte kaydeder. Depodaki miktardan
   * fazlası 409 INSUFFICIENT_STOCK döner; `force` ile yine de kaydedilir
   * (bakiye eksiye düşer ve eksik girişi gösterir).
   */
  create(access: Access, dto: CreateWastesDto) {
    const key = wasteKey(dto);
    const answer = async (tx: Tx, branch: StockBranch, ids: string[]) => {
      const rows = await tx.stockWaste.findMany({ where: { id: { in: ids } }, include: WASTE_INCLUDE });
      const show = seesCost(access, [branch]);
      return { items: rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).map((w) => this.view(w, new Map([[branch.id, branch]]), () => show, access)) };
    };
    return refuseReused(this.db.run(access, async (tx) => {
      if (key) {
        // Kimlik, yetki denetiminden sonra aranır: yetkisi olmayan kullanıldığını öğrenmez.
        const { branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_WASTE']);
        const saved = await findRepeat(tx, branch.id, key);
        if (saved) return { ...(await answer(tx, branch, saved)), duplicate: true };
      }
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_WASTE'], { active: true });
      const wasteDate = documentDay(dto.wasteDate, branch);
      await ensureWasteReasons(tx, access.accountId, warehouse.businessId);
      const units = await unitMap(tx);
      const [cards, reasons] = await Promise.all([
        tx.stockProduct.findMany({ where: { id: { in: [...new Set(dto.lines.map((l) => l.productId))] } }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } }),
        tx.stockWasteReason.findMany({ where: { id: { in: [...new Set(dto.lines.map((l) => l.reasonId))] } }, select: { id: true, name: true, businessId: true, archivedAt: true } }),
      ]);
      const cardOf = new Map(cards.map((p) => [p.id, p]));
      const reasonOf = new Map(reasons.map((r) => [r.id, r]));
      const batchId = dto.lines.length > 1 ? randomUUID() : null;
      const prepared = dto.lines.map((l, i) => {
        const p = cardOf.get(l.productId);
        if (!p || p.businessId !== warehouse.businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
        if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; zayi girilemez.', { ad: p.name }));
        const reason = reasonOf.get(l.reasonId);
        if (!reason || reason.businessId !== warehouse.businessId) throw new BadRequestException(tmsg('{ad}: zayi nedeni bulunamadı.', { ad: p.name }));
        if (reason.archivedAt) throw new BadRequestException(tmsg('"{ad}" nedeni arşivde; başka bir neden seçin.', { ad: reason.name }));
        const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
        const base = convertQuantity(l.quantity, from, to);
        if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
        return { id: randomUUID(), line: l, product: p, reason, base };
      });
      const name = await actorName(tx, access);
      await this.ledger.post(
        tx,
        { accountId: access.accountId, userId: access.userId, name },
        prepared.map((p) => ({
          warehouseId: warehouse.id,
          productId: p.product.id,
          type: 'WASTE' as const,
          quantity: p.base.neg(),
          enteredQuantity: dec(p.line.quantity),
          enteredUnitId: p.line.unitId,
          businessDate: wasteDate,
          sourceType: 'WASTE',
          sourceId: p.id,
          reasonCode: p.reason.id,
          note: p.line.note,
          lotId: p.line.lotId ?? null,
        })),
        { allowNegative: !!dto.force },
      );
      // Ürün kartları kilitli: zayi tutarı o andaki son alış fiyatıyla hesaplanır.
      const costs = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...cardOf.keys()] } }, select: { id: true, lastCost: true } })).map((c) => [c.id, c.lastCost]));
      await tx.stockWaste.createMany({
        data: prepared.map((p) => ({
          id: p.id,
          accountId: access.accountId,
          businessId: warehouse.businessId,
          branchId: branch.id,
          warehouseId: warehouse.id,
          productId: p.product.id,
          reasonId: p.reason.id,
          wasteDate,
          quantity: p.line.quantity,
          unitId: p.line.unitId,
          baseQuantity: p.base,
          costAmount: valueOf(p.base, costs.get(p.product.id)),
          note: p.line.note?.trim() || null,
          batchId,
          createdById: access.userId,
          createdByName: name,
        })),
      });
      for (const p of prepared) {
        await audit(tx, access, {
          action: 'stock.waste_created',
          entityType: 'STOCK_WASTE',
          entityId: p.id,
          meta: { branchId: branch.id, warehouse: warehouse.name, product: p.product.name, quantity: p.line.quantity, unit: units.get(p.line.unitId)!.abbreviation, reason: p.reason.name, wasteDate: iso(wasteDate), forced: !!dto.force },
        });
      }
      const ids = prepared.map((p) => p.id);
      if (key) await rememberRequest(tx, access.accountId, branch.id, key, ids);
      return answer(tx, branch, ids);
    }));
  }

  private async where(tx: Tx, access: Access, q: WasteQueryDto) {
    const branches = await visibleBranches(tx, access, WASTE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30);
    const text = q.q?.trim();
    const where: Prisma.StockWasteWhereInput = {
      branchId: { in: branches.map((b) => b.id) },
      wasteDate: { gte: range.from, lte: range.to },
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.reasonId ? { reasonId: q.reasonId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(text
        ? {
            OR: [
              { product: trContains('name', text) },
              { product: trContains('code', text) },
              trContains('note', text),
              trContains('createdByName', text),
            ],
          }
        : {}),
    };
    return { where, branches, range };
  }

  private view(w: WasteRow, branches: Map<string, StockBranch>, showCost: (branchId: string) => boolean, access: Access) {
    const branch = branches.get(w.branchId);
    return {
      id: w.id,
      wasteDate: iso(w.wasteDate),
      status: w.status,
      productId: w.productId,
      productName: w.product.name,
      productCode: w.product.code,
      quantity: Number(w.quantity),
      unit: w.unit.abbreviation,
      baseQuantity: Number(w.baseQuantity),
      baseUnit: w.product.unit.abbreviation,
      // Maliyeti stok değerini gören ya da stoku yöneten görür.
      costAmount: showCost(w.branchId) ? w.costAmount : null,
      reasonId: w.reasonId,
      reasonName: labelText(w.reason.name),
      note: w.note,
      warehouseId: w.warehouseId,
      warehouseName: w.warehouse.name,
      branchId: w.branchId,
      branchName: branch?.name ?? '',
      hasPhoto: !!w.photoKey,
      batchId: w.batchId,
      createdByName: w.createdByName,
      createdAt: w.createdAt,
      cancelledAt: w.cancelledAt,
      cancelledByName: w.cancelledByName,
      cancelReason: w.cancelReason,
      canCancel: w.status === 'ACTIVE' && !w.posTicketId && !!branch && access.coversBranch('STOCK_WASTE', branch),
      // POS-4b: satış ekranı zayisi adisyon numarasıyla (stoktan iptal edilmez; adisyondan geri alınır).
      source: w.posTicketId ? ('POS' as const) : ('MANUAL' as const),
      posTicketId: w.posTicketId,
      posTicketNumber: w.posTicketNumber,
    };
  }

  /** Zayi kayıtları: sayfalı liste, toplamlar ve seçilen kırılıma göre özet. */
  list(access: Access, q: WasteQueryDto) {
    requireAny(access, WASTE_READERS);
    return this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.where(tx, access, q);
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      for (const id of businessIds) await ensureWasteReasons(tx, access.accountId, id);
      const page = q.page ?? 1;
      const active: Prisma.StockWasteWhereInput = { ...where, status: q.status ?? 'ACTIVE' };
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const costBranches = new Set(branches.filter((b) => seesCost(access, [b])).map((b) => b.id));
      const showCost = (branchId: string) => costBranches.has(branchId);
      const seesAllCost = branches.every((b) => costBranches.has(b.id));
      const [rows, count, sum, unpriced, reasons] = await Promise.all([
        tx.stockWaste.findMany({ where, include: WASTE_INCLUDE, orderBy: [{ wasteDate: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.stockWaste.count({ where }),
        tx.stockWaste.aggregate({ where: active, _sum: { costAmount: true }, _count: { _all: true } }),
        tx.stockWaste.count({ where: { ...active, costAmount: null } }),
        tx.stockWasteReason.findMany({ where: { businessId: { in: businessIds } }, select: { id: true, name: true, businessId: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      ]);
      const groupBy = q.groupBy ?? 'reason';
      const groups = await this.groups(tx, active, groupBy, seesAllCost);
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize: PAGE_SIZE,
        count,
        items: rows.map((w) => this.view(w, branchOf, showCost, access)),
        total: { count: sum._count._all, cost: seesAllCost ? (sum._sum.costAmount ?? 0) : null, unpricedCount: seesAllCost ? unpriced : null },
        groupBy,
        groups,
        reasons: reasons.map((r) => ({ id: r.id, name: labelText(r.name), businessId: r.businessId, archived: !!r.archivedAt })),
        canCreate: access.has('STOCK_WASTE'),
        seesCost: seesAllCost,
      };
    });
  }

  /** Dönemin zayi tutarı, hemen önceki eşit uzunluktaki döneme göre neden değişti. İptal edilen kayıt girmez. */
  why(access: Access, q: WasteQueryDto) {
    requireAny(access, WASTE_READERS);
    return this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.where(tx, access, q);
      if (!seesCost(access, branches)) throw new ForbiddenException('Zayi maliyetini görme yetkiniz yok.');
      const prev = previousRange(range.fromDay, range.toDay);
      const read = async (from: Date, to: Date): Promise<WasteWhyRow[]> => {
        const g = await tx.stockWaste.groupBy({ by: ['productId', 'reasonId', 'branchId', 'wasteDate'], where: { ...where, status: 'ACTIVE', wasteDate: { gte: from, lte: to } }, _sum: { costAmount: true, baseQuantity: true }, _count: { _all: true, costAmount: true } });
        const keys = g.map((x) => ({ productId: x.productId, reasonId: x.reasonId, branchId: x.branchId, day: iso(x.wasteDate) }));
        // Aynı gün hem fiyatlı hem fiyatsız kaydı olan ürün: miktar birim fiyatı bozmasın diye fiyatsızın miktarı ayrılır.
        const mixed = g.some((x) => x._count.costAmount && x._count.costAmount < x._count._all);
        const free = mixed ? await tx.stockWaste.groupBy({ by: ['productId', 'reasonId', 'branchId', 'wasteDate'], where: { ...where, status: 'ACTIVE', wasteDate: { gte: from, lte: to }, costAmount: null }, _sum: { baseQuantity: true } }) : [];
        const freeOf = new Map(free.map((x) => [`${x.productId}|${x.reasonId}|${x.branchId}|${iso(x.wasteDate)}`, Number(x._sum.baseQuantity ?? 0)]));
        return g.flatMap((x, i): WasteWhyRow[] => {
          const k = keys[i];
          const priced = x._count.costAmount;
          const unpriced = x._count._all - priced;
          const freeQty = priced && unpriced ? (freeOf.get(`${k.productId}|${k.reasonId}|${k.branchId}|${k.day}`) ?? 0) : 0;
          return [
            ...(priced ? [{ ...k, quantity: Number(x._sum.baseQuantity ?? 0) - freeQty, cost: x._sum.costAmount ?? 0, count: priced }] : []),
            ...(unpriced ? [{ ...k, quantity: priced ? freeQty : Number(x._sum.baseQuantity ?? 0), cost: null, count: unpriced }] : []),
          ];
        });
      };
      const before = await read(new Date(`${prev.from}T00:00:00Z`), new Date(`${prev.to}T00:00:00Z`));
      const w = wasteWhy(before, await read(range.from, range.to));
      const products = await tx.stockProduct.findMany({ where: { id: { in: w.products.items.map((p) => p.key) } }, select: { id: true, name: true, unit: true, displayUnit: true } });
      const reasons = await tx.stockWasteReason.findMany({ where: { id: { in: w.reasons.items.map((r) => r.key) } }, select: { id: true, name: true } });
      const productOf = new Map(products.map((p) => [p.id, p]));
      const reasonOf = new Map(reasons.map((r) => [r.id, r.name]));
      const branchOf = new Map(branches.map((b) => [b.id, b.name]));
      return {
        from: range.fromDay,
        to: range.toDay,
        previous: prev,
        ...w,
        products: {
          ...w.products,
          items: w.products.items.map((p) => {
            const x = productOf.get(p.key)!;
            return { ...p, label: x.name, unit: unitView(x.unit), displayUnit: x.displayUnit ? unitView(x.displayUnit) : null };
          }),
        },
        reasons: { ...w.reasons, items: w.reasons.items.map((r) => ({ ...r, label: labelText(reasonOf.get(r.key)) ?? '' })) },
        branches: { ...w.branches, items: w.branches.items.map((b) => ({ ...b, label: branchOf.get(b.key) ?? '' })) },
      };
    });
  }

  /** Son dört haftada hep aynı gün atılan ürünler. Tarih ve durum süzgeci uygulanmaz; dün biter. */
  weekdays(access: Access, q: WasteQueryDto) {
    requireAny(access, WASTE_READERS);
    return this.db.run(access, async (tx) => {
      const all = await visibleBranches(tx, access, WASTE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const today = Date.parse(`${stockReportDay(all)}T00:00:00Z`);
      const [from, to] = [iso(new Date(today - WINDOW_DAYS * 86_400_000)), iso(new Date(today - 86_400_000))];
      const { where, branches } = await this.where(tx, access, { ...q, from, to, status: 'ACTIVE' });
      const g = await tx.stockWaste.groupBy({ by: ['productId', 'reasonId', 'branchId', 'wasteDate'], where, _sum: { costAmount: true, baseQuantity: true }, _count: { _all: true, costAmount: true } });
      const reasons = new Map((await tx.stockWasteReason.findMany({ where: { id: { in: [...new Set(g.map((x) => x.reasonId))] } }, select: { id: true, name: true, systemKey: true } })).map((r) => [r.id, r]));
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const showCost = new Set(branches.filter((b) => seesCost(access, [b])).map((b) => b.id));
      // Maliyeti görülmeyen şubenin tutarı sıralamayı da etkilemez.
      const r = wasteWeekdays(
        g.map((x) => ({ productId: x.productId, reasonId: x.reasonId, branchId: x.branchId, day: iso(x.wasteDate), quantity: Number(x._sum.baseQuantity ?? 0), cost: showCost.has(x.branchId) && x._count.costAmount === x._count._all ? (x._sum.costAmount ?? 0) : null })),
        (id) => reasons.get(id)?.systemKey ?? null,
      );
      const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: r.items.map((i) => i.productId) } }, select: { id: true, name: true, unit: true, displayUnit: true } })).map((p) => [p.id, p]));
      return {
        from,
        to,
        weeks: WEEKS,
        more: r.more,
        items: r.items.map((i) => {
          const p = products.get(i.productId)!;
          const branch = branchOf.get(i.branchId)!;
          const nameOf = (id: string) => labelText(reasons.get(id)?.name) ?? '';
          return { ...i, days: i.days.map((d) => ({ ...d, reasonName: nameOf(d.reasonId) })), productName: p.name, unit: unitView(p.unit), displayUnit: p.displayUnit ? unitView(p.displayUnit) : null, branchName: branch.name, reasonName: nameOf(i.reasonId), canAssign: access.coversBranch('TASK_MANAGE', branch) };
        }),
      };
    });
  }

  /** Kırılım özeti (nedene, ürüne ya da güne göre). Miktar yalnızca ürün kırılımında anlamlıdır. */
  private async groups(tx: Tx, where: Prisma.StockWasteWhereInput, groupBy: 'reason' | 'product' | 'day', showCost: boolean) {
    const cost = (v: number | null | undefined) => (showCost ? (v ?? 0) : null);
    // Fiyatı bilinmeyen kayıt toplamı eksik bırakır; sayısı yalnız maliyeti görene gider.
    const unpriced = (c: { _all: number; costAmount: number }) => (showCost ? c._all - c.costAmount : null);
    if (groupBy === 'product') {
      const g = await tx.stockWaste.groupBy({ by: ['productId'], where, _sum: { costAmount: true, baseQuantity: true }, _count: { _all: true, costAmount: true } });
      const products = await tx.stockProduct.findMany({ where: { id: { in: g.map((x) => x.productId) } }, select: { id: true, name: true, unit: { select: { abbreviation: true } } } });
      const of = new Map(products.map((p) => [p.id, p]));
      return g
        .map((x) => ({ key: x.productId, label: of.get(x.productId)?.name ?? '', count: x._count._all, quantity: Number(x._sum.baseQuantity ?? 0) as number | null, unit: of.get(x.productId)?.unit.abbreviation ?? (null as string | null), cost: cost(x._sum.costAmount), unpricedCount: unpriced(x._count) }))
        .sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.count - a.count || a.label.localeCompare(b.label, 'tr'));
    }
    if (groupBy === 'day') {
      const g = await tx.stockWaste.groupBy({ by: ['wasteDate'], where, _sum: { costAmount: true }, _count: { _all: true, costAmount: true }, orderBy: { wasteDate: 'desc' } });
      return g.map((x) => ({ key: iso(x.wasteDate), label: iso(x.wasteDate), count: x._count._all, quantity: null as number | null, unit: null as string | null, cost: cost(x._sum.costAmount), unpricedCount: unpriced(x._count) }));
    }
    const g = await tx.stockWaste.groupBy({ by: ['reasonId'], where, _sum: { costAmount: true }, _count: { _all: true, costAmount: true } });
    const reasons = await tx.stockWasteReason.findMany({ where: { id: { in: g.map((x) => x.reasonId) } }, select: { id: true, name: true } });
    const of = new Map(reasons.map((r) => [r.id, r.name]));
    return g
      .map((x) => ({ key: x.reasonId, label: labelText(of.get(x.reasonId)) ?? '', count: x._count._all, quantity: null as number | null, unit: null as string | null, cost: cost(x._sum.costAmount), unpricedCount: unpriced(x._count) }))
      .sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.count - a.count || a.label.localeCompare(b.label, 'tr'));
  }

  async export(access: Access, q: WasteQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, WASTE_READERS);
    const { rows, range } = await this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.where(tx, access, q);
      const list = await tx.stockWaste.findMany({ where, include: WASTE_INCLUDE, orderBy: [{ wasteDate: 'desc' }, { createdAt: 'desc' }], take: EXPORT_LIMIT });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const costBranches = new Set(branches.filter((b) => seesCost(access, [b])).map((b) => b.id));
      return { rows: list.map((w) => this.view(w, branchOf, (id) => costBranches.has(id), access)), range };
    });
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.wasteDate },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Depo'), value: (r) => r.warehouseName },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün adı'), value: (r) => r.productName },
      { header: t(lang, 'Miktar'), value: (r) => r.quantity },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Neden'), value: (r) => r.reasonName },
      { header: t(lang, 'Tutar (TL)'), value: (r) => tl(r.costAmount) },
      { header: t(lang, 'Not'), value: (r) => r.note ?? '' },
      { header: t(lang, 'Durum'), value: (r) => (r.status === 'CANCELLED' ? t(lang, 'İptal') : t(lang, 'Geçerli')) },
      { header: t(lang, 'Kaydeden'), value: (r) => r.createdByName },
    ];
    return exportFile(`zayi-kayitlari-${range.fromDay}_${range.toDay}`, 'Zayi kayıtları', q.format, columns, rows, { from: range.fromDay, to: range.toDay }, lang);
  }

  /** Zayi kaydını iptal eder: miktar ters hareketle stoka geri yazılır. */
  cancel(access: Access, id: string, dto: CancelDto) {
    return this.db.run(access, async (tx) => {
      await lockRows(tx, 'stock_wastes', [id]);
      const w = await tx.stockWaste.findUnique({ where: { id } });
      if (!w) throw new NotFoundException('Zayi kaydı bulunamadı.');
      const { warehouse, branch } = await coveredWarehouse(tx, access, w.warehouseId, ['STOCK_WASTE']);
      if (w.status !== 'ACTIVE') throw new ConflictException('Bu kayıt zaten iptal edilmiş.');
      if (w.posTicketId) throw new ConflictException(tmsg('Satış ekranı zayisi stoktan iptal edilmez; adisyondan{deger} geri alınır.', { deger: w.posTicketNumber ? ` (#${w.posTicketNumber})` : '' }));
      const name = await actorName(tx, access);
      await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, [
        {
          warehouseId: w.warehouseId,
          productId: w.productId,
          type: 'WASTE_REVERSAL',
          quantity: w.baseQuantity,
          enteredQuantity: w.quantity,
          enteredUnitId: w.unitId,
          businessDate: w.wasteDate,
          sourceType: 'WASTE',
          sourceId: w.id,
          reasonCode: w.reasonId,
          note: dto.reason,
        },
      ]);
      await tx.stockWaste.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: access.userId, cancelledByName: name, cancelReason: dto.reason.trim() } });
      await audit(tx, access, { action: 'stock.waste_cancelled', entityType: 'STOCK_WASTE', entityId: id, meta: { branchId: branch.id, warehouse: warehouse.name, quantity: Number(w.quantity), reason: dto.reason.trim() } });
      const row = await tx.stockWaste.findUniqueOrThrow({ where: { id }, include: WASTE_INCLUDE });
      return this.view(row, new Map([[branch.id, branch]]), () => seesCost(access, [branch]), access);
    });
  }

  // --- Fotoğraf (isteğe bağlı, kayıt başına bir tane) ---

  async setPhoto(access: Access, id: string, file: UploadedPhoto | undefined) {
    requireAny(access, ['STOCK_WASTE']);
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPhotoBytes()) throw new BadRequestException(tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb: Math.round(maxPhotoBytes() / 1024 / 1024) }));
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.' });
    const key = StockPhotoStorage.keyFor(access.accountId, id, randomUUID(), kind.ext);
    let written = false;
    let oldKey: string | null = null;
    try {
      await this.db.run(access, async (tx) => {
        await lockRows(tx, 'stock_wastes', [id]);
        const w = await tx.stockWaste.findUnique({ where: { id }, select: { id: true, branchId: true, status: true, photoKey: true, createdById: true } });
        if (!w) throw new NotFoundException('Zayi kaydı bulunamadı.');
        await coveredBranch(tx, access, w.branchId, ['STOCK_WASTE']);
        if (w.status !== 'ACTIVE') throw new ConflictException('İptal edilmiş kayda fotoğraf eklenemez.');
        oldKey = w.photoKey;
        await tx.stockWaste.update({ where: { id }, data: { photoKey: key, photoMime: kind.mime, photoSize: file.size } });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.photos.save(key, file.buffer);
        written = true;
      });
    } catch (e) {
      if (written) await this.photos.remove(key);
      throw e;
    }
    if (oldKey) await this.photos.remove(oldKey);
    return { hasPhoto: true };
  }

  async photo(access: Access, id: string): Promise<{ data: Buffer; mimeType: string }> {
    requireAny(access, WASTE_READERS);
    const row = await this.db.run(access, async (tx) => {
      const w = await tx.stockWaste.findUnique({ where: { id }, select: { branchId: true, photoKey: true, photoMime: true } });
      if (!w) throw new NotFoundException('Zayi kaydı bulunamadı.');
      await coveredBranch(tx, access, w.branchId, WASTE_READERS);
      return w;
    });
    if (!row.photoKey || !row.photoMime) throw new NotFoundException('Bu kaydın fotoğrafı yok.');
    try {
      return { data: await this.photos.read(row.photoKey), mimeType: row.photoMime };
    } catch {
      throw new NotFoundException('Fotoğraf dosyası bulunamadı.');
    }
  }

  async removePhoto(access: Access, id: string) {
    requireAny(access, ['STOCK_WASTE']);
    const key = await this.db.run(access, async (tx) => {
      const w = await tx.stockWaste.findUnique({ where: { id }, select: { branchId: true, photoKey: true } });
      if (!w) throw new NotFoundException('Zayi kaydı bulunamadı.');
      const branch = await coveredBranch(tx, access, w.branchId, ['STOCK_WASTE']);
      if (!branch) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
      if (w.photoKey) await tx.stockWaste.update({ where: { id }, data: { photoKey: null, photoMime: null, photoSize: null } });
      return w.photoKey;
    });
    if (key) await this.photos.remove(key);
  }
}
