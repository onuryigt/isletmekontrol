/**
 * Kardo üstünlük turu (sevkiyat): teslim farkı fotoğrafları ve fark raporu.
 *
 * Fotoğraf yalnız teslim alınmış transfere, hedef şubede transfer yetkisi
 * olan kişi tarafından eklenir (transfer başına en çok 20). Dosyalar zayi
 * fotoğraflarıyla aynı kökte durur; API yetkiyi denetleyip kendisi okur.
 *
 * Fark raporu: farkla teslim alınmış transferlerin farklı satırları;
 * gönderilen, sayılan, hasarlı, fark, neden, akıbet ve kayıp değeri.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { detectImage, maxPhotoBytes } from '../workforce/task-photo-storage';
import { seesTransferCost } from './cost-access';
import { coveredBranch, iso, requireAny, resolveRange, stockReportDay, visibleBranches } from './stock-common';
import { StockPhotoStorage } from './stock-photo-storage';
import { ExportFile, exportFile } from './stock-products.service';
import { decisionOf, lossValue, REASON_LABEL, SHORTAGE_LABEL } from './stock-shipping';
import type { DifferenceQueryDto, RepeatQueryDto } from './stock-shipping.dto';
import { type ReceivedLine, type RouteTotal, transferRepeats } from './transfer-repeats';
import type { UploadedPhoto } from './stock-wastes.service';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { labelText } from '../i18n/label-text';

const READERS = ['STOCK_VIEW', 'STOCK_TRANSFER'] as const;
const MAX_PHOTOS = 20;
const REPEAT_LIMIT = 10_000;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

@Injectable()
export class StockShippingService {
  constructor(
    private readonly db: PrismaService,
    private readonly photos: StockPhotoStorage,
  ) {}

  // -------------------------------------------------------------------------
  // Fark fotoğrafı
  // -------------------------------------------------------------------------

  async addPhoto(access: Access, transferId: string, lineId: string | undefined, file: UploadedPhoto | undefined) {
    requireAny(access, ['STOCK_TRANSFER']);
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPhotoBytes()) throw new BadRequestException(tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb: Math.round(maxPhotoBytes() / 1024 / 1024) }));
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.' });
    const photoId = randomUUID();
    const key = StockPhotoStorage.keyFor(access.accountId, transferId, photoId, kind.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const t = await tx.stockTransfer.findUnique({ where: { id: transferId }, select: { id: true, documentNo: true, status: true, targetBranchId: true } });
        if (!t) throw new NotFoundException('Transfer bulunamadı.');
        await coveredBranch(tx, access, t.targetBranchId, ['STOCK_TRANSFER']);
        if (t.status !== 'RECEIVED') throw new ConflictException('Fark fotoğrafı yalnız teslim alınmış transfere eklenir.');
        if (lineId && !(await tx.stockTransferLine.findFirst({ where: { id: lineId, transferId }, select: { id: true } }))) throw new BadRequestException('Satır bu transfere ait değil.');
        if ((await tx.stockTransferPhoto.count({ where: { transferId } })) >= MAX_PHOTOS) throw new ConflictException(tmsg('Bir transfere en çok {sayi} fotoğraf eklenir.', { sayi: MAX_PHOTOS }));
        const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
        const row = await tx.stockTransferPhoto.create({
          data: { id: photoId, accountId: access.accountId, transferId, lineId: lineId ?? null, photoKey: key, photoMime: kind.mime, photoSize: file.size, createdById: access.userId, createdByName: me?.user.fullName ?? '' },
          select: { id: true, lineId: true, createdByName: true, createdAt: true },
        });
        await audit(tx, access, { action: 'stock.transfer_photo_added', entityType: 'STOCK_TRANSFER', entityId: transferId, meta: { documentNo: t.documentNo, photoId, lineId: lineId ?? null } });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.photos.save(key, file.buffer);
        written = true;
        return row;
      });
    } catch (e) {
      if (written) await this.photos.remove(key);
      throw e;
    }
  }

  async photo(access: Access, transferId: string, photoId: string): Promise<{ data: Buffer; mimeType: string }> {
    requireAny(access, READERS);
    const row = await this.db.run(access, async (tx) => {
      const p = await tx.stockTransferPhoto.findFirst({ where: { id: photoId, transferId } });
      if (!p) throw new NotFoundException('Fotoğraf bulunamadı.');
      await this.assertSees(tx, access, transferId);
      return p;
    });
    try {
      return { data: await this.photos.read(row.photoKey), mimeType: row.photoMime };
    } catch {
      throw new NotFoundException('Fotoğraf dosyası bulunamadı.');
    }
  }

  async removePhoto(access: Access, transferId: string, photoId: string) {
    requireAny(access, ['STOCK_TRANSFER']);
    const key = await this.db.run(access, async (tx) => {
      const p = await tx.stockTransferPhoto.findFirst({ where: { id: photoId, transferId } });
      if (!p) throw new NotFoundException('Fotoğraf bulunamadı.');
      const t = await tx.stockTransfer.findUniqueOrThrow({ where: { id: transferId }, select: { documentNo: true, targetBranchId: true } });
      await coveredBranch(tx, access, t.targetBranchId, ['STOCK_TRANSFER']);
      await tx.stockTransferPhoto.delete({ where: { id: p.id } });
      await audit(tx, access, { action: 'stock.transfer_photo_removed', entityType: 'STOCK_TRANSFER', entityId: transferId, meta: { documentNo: t.documentNo, photoId } });
      return p.photoKey;
    });
    await this.photos.remove(key);
  }

  private async assertSees(tx: Tx, access: Access, transferId: string) {
    const t = await tx.stockTransfer.findUnique({ where: { id: transferId }, select: { sourceBranchId: true, targetBranchId: true } });
    if (!t) throw new NotFoundException('Transfer bulunamadı.');
    const seen = new Set((await visibleBranches(tx, access, READERS, { includeArchived: true })).map((b) => b.id));
    if (!seen.has(t.sourceBranchId) && !seen.has(t.targetBranchId)) throw new ForbiddenException('Bu transfer yetki alanınızda değil.');
  }

  // -------------------------------------------------------------------------
  // Fark raporu
  // -------------------------------------------------------------------------

  private async rows(tx: Tx, access: Access, q: DifferenceQueryDto, take: number) {
    const branches = await visibleBranches(tx, access, READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const ids = branches.map((b) => b.id);
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30);
    const where: Prisma.StockTransferWhereInput = {
      hasDifference: true,
      status: 'RECEIVED',
      transferDate: { gte: range.from, lte: range.to },
      OR: [{ sourceBranchId: { in: ids } }, { targetBranchId: { in: ids } }],
      ...(q.decision ? { sourceDecides: true, differenceDecidedAt: q.decision === 'PENDING' ? null : { not: null } } : {}),
      ...(q.warehouseId ? { AND: [{ OR: [{ sourceWarehouseId: q.warehouseId }, { targetWarehouseId: q.warehouseId }] }] } : {}),
    };
    const list = await tx.stockTransfer.findMany({
      where,
      include: {
        sourceWarehouse: { select: { name: true } },
        targetWarehouse: { select: { name: true } },
        lines: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, code: true } }, unit: { select: { abbreviation: true } } } },
      },
      orderBy: [{ transferDate: 'desc' }, { createdAt: 'desc' }],
      take,
    });
    const branchIds = [...new Set(list.flatMap((t) => [t.sourceBranchId, t.targetBranchId]))];
    const names = new Map((branchIds.length ? await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : []).map((b) => [b.id, b.name]));
    const photoCounts = list.length ? await tx.stockTransferPhoto.groupBy({ by: ['transferId'], where: { transferId: { in: list.map((t) => t.id) } }, _count: { _all: true } }) : [];
    const photosOf = new Map(photoCounts.map((p) => [p.transferId, p._count._all]));
    const items = [];
    for (const t of list)
      for (const l of t.lines) {
        const sent = Number(l.quantity);
        const received = l.receivedQuantity === null ? sent : Number(l.receivedQuantity);
        const damaged = l.damagedQuantity === null ? 0 : Number(l.damagedQuantity);
        if (received === sent && damaged === 0) continue;
        if (q.reason && l.differenceReason !== q.reason) continue;
        items.push({
          transferId: t.id,
          lineId: l.id,
          documentNo: t.documentNo,
          transferDate: iso(t.transferDate),
          receivedAt: t.receivedAt,
          receivedByName: t.receivedByName,
          source: `${names.get(t.sourceBranchId) ?? ''} / ${t.sourceWarehouse.name}`,
          target: `${names.get(t.targetBranchId) ?? ''} / ${t.targetWarehouse.name}`,
          productId: l.productId,
          productName: l.product.name,
          productCode: l.product.code,
          unit: l.unit.abbreviation,
          sent,
          received,
          damaged,
          difference: Math.round((received - sent) * 10_000) / 10_000,
          reason: l.differenceReason,
          reasonLabel: l.differenceReason ? labelText(REASON_LABEL[l.differenceReason as keyof typeof REASON_LABEL]) : '',
          note: l.differenceNote,
          shortageAction: t.shortageAction,
          shortageActionLabel: t.shortageAction ? labelText(SHORTAGE_LABEL[t.shortageAction as keyof typeof SHORTAGE_LABEL]) : '',
          /** Gönderenin kararı: bekliyor, verildi; karar teslimde verildiyse boş. */
          decision: decisionOf(t),
          decidedByName: t.differenceDecidedByName,
          decisionNote: t.differenceDecisionNote,
          seesCost: seesTransferCost(access, t),
          lossAmount: seesTransferCost(access, t) ? lossValue(l, t.shortageAction) : null,
          photoCount: photosOf.get(t.id) ?? 0,
        });
      }
    return { items, range };
  }

  differences(access: Access, q: DifferenceQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const { items, range } = await this.rows(tx, access, q, 1000);
      const seesAll = items.every((i) => i.seesCost);
      const transfers = new Set(items.map((i) => i.transferId)).size;
      return {
        from: range.fromDay,
        to: range.toDay,
        items: items.map(({ seesCost: _sees, ...i }) => i),
        total: {
          transfers,
          lines: items.length,
          short: items.filter((i) => i.difference < 0).length,
          over: items.filter((i) => i.difference > 0).length,
          damaged: items.filter((i) => i.damaged > 0).length,
          /** Gönderenin kararını bekleyen transfer sayısı; eksikleri kayıp tutarında yoktur. */
          pendingDecisions: new Set(items.filter((i) => i.decision === 'PENDING').map((i) => i.transferId)).size,
          lossAmount: seesAll ? items.reduce((s, i) => s + (i.lossAmount ?? 0), 0) : null,
          /** Kaybının fiyatı bilinmeyen satır sayısı; toplam bu satırları içermez. */
          unpricedCount: seesAll ? items.filter((i) => i.lossAmount === null).length : null,
        },
      };
    });
  }

  /** Tekrar eden eksik ve hasar. Kıyas için kişinin gördüğü bütün yönler okunur, yalnız süzgece girenler listelenir. */
  repeats(access: Access, q: RepeatQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const chosen = await visibleBranches(tx, access, READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const seen = await visibleBranches(tx, access, READERS, { includeArchived: true });
      const range = resolveRange(q.from, q.to, stockReportDay(chosen), 30);
      const ids = seen.map((b) => b.id);
      // Yalnız sorunlu satırlar okunur; sorunsuzları veritabanı sayar: zincirde binlerce sevkiyat olabilir.
      const found = await tx.stockTransferLine.findMany({
        where: {
          quantity: { gt: 0 },
          OR: [{ receivedQuantity: { lt: tx.stockTransferLine.fields.quantity } }, { damagedQuantity: { gt: 0 } }],
          transfer: { status: 'RECEIVED', transferDate: { gte: range.from, lte: range.to }, OR: [{ sourceBranchId: { in: ids } }, { targetBranchId: { in: ids } }] },
        },
        select: {
          productId: true, quantity: true, baseQuantity: true, baseCost: true, unpriced: true, receivedQuantity: true, damagedQuantity: true, differenceReason: true,
          transfer: { select: { id: true, transferDate: true, shortageAction: true, sourceBranchId: true, sourceBusinessId: true, sourceWarehouseId: true, targetBranchId: true, targetBusinessId: true, targetWarehouseId: true } },
        },
        orderBy: [{ transfer: { transferDate: 'desc' } }, { transfer: { createdAt: 'desc' } }, { id: 'asc' }],
        take: REPEAT_LIMIT + 1,
      });
      // Sınıra gelindiyse yarım kalan gün atılır; sayım da kalan günlerle yapılır, oran bozulmaz.
      const limited = found.length > REPEAT_LIMIT;
      const cut = limited ? found[REPEAT_LIMIT].transfer.transferDate : null;
      const bad = cut ? found.filter((l) => l.transfer.transferDate > cut) : found;
      const from = cut ? new Date(cut.getTime() + 86_400_000) : range.from;
      const pick = new Set(chosen.map((b) => b.id));
      const shown = new Set(bad.map((l) => l.transfer).filter((x) => (pick.has(x.sourceBranchId) || pick.has(x.targetBranchId)) && (!q.warehouseId || x.sourceWarehouseId === q.warehouseId || x.targetWarehouseId === q.warehouseId)).map((x) => x.id));
      const lines = bad.map(({ transfer: x, ...l }): ReceivedLine => {
        const base = (n: Prisma.Decimal) => Number(l.baseQuantity.mul(n).div(l.quantity));
        const short = Prisma.Decimal.max(l.quantity.sub(l.receivedQuantity ?? l.quantity), 0);
        return { transferId: x.id, day: iso(x.transferDate), productId: l.productId, sourceWarehouseId: x.sourceWarehouseId, sourceBranchId: x.sourceBranchId, targetBranchId: x.targetBranchId, sent: Number(l.baseQuantity), short: base(short), damaged: l.damagedQuantity ? base(l.damagedQuantity) : 0, loss: seesTransferCost(access, x) ? lossValue(l, x.shortageAction) : null, reason: l.differenceReason };
      });
      const uuids = (list: Iterable<string>) => Prisma.sql`ANY(${[...new Set(list)]}::uuid[])`;
      const totals = lines.length
        ? await tx.$queryRaw<RouteTotal[]>(Prisma.sql`
            SELECT l.product_id::text AS "productId", t.source_warehouse_id::text AS "sourceWarehouseId", t.source_branch_id::text AS "sourceBranchId", t.target_branch_id::text AS "targetBranchId",
              count(DISTINCT t.id)::int AS shipments,
              (count(DISTINCT t.id) FILTER (WHERE s.shown))::int AS "shownShipments",
              coalesce(sum(l.base_quantity) FILTER (WHERE s.shown), 0)::float8 AS "shownSent"
            FROM stock_transfers t
            JOIN stock_transfer_lines l ON l.transfer_id = t.id AND l.account_id = t.account_id
            CROSS JOIN LATERAL (SELECT (t.source_branch_id = ${uuids(pick)} OR t.target_branch_id = ${uuids(pick)})
              ${q.warehouseId ? Prisma.sql`AND (t.source_warehouse_id = ${q.warehouseId}::uuid OR t.target_warehouse_id = ${q.warehouseId}::uuid)` : Prisma.empty} AS shown) s
            WHERE t.account_id = ${access.accountId}::uuid AND t.status = 'RECEIVED' AND t.transfer_date BETWEEN ${from}::date AND ${range.to}::date
              AND (t.source_branch_id = ${uuids(ids)} OR t.target_branch_id = ${uuids(ids)})
              AND t.source_warehouse_id = ${uuids(lines.map((l) => l.sourceWarehouseId))} AND l.product_id = ${uuids(lines.map((l) => l.productId))} AND l.quantity > 0
            GROUP BY 1, 2, 3, 4`)
        : [];
      const rows = transferRepeats(lines, totals, (l) => shown.has(l.transferId)).slice(0, 50);
      const [products, warehouses, targets] = await Promise.all([
        tx.stockProduct.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, name: true, unit: { select: { abbreviation: true } } } }),
        tx.stockWarehouse.findMany({ where: { id: { in: rows.map((r) => r.sourceWarehouseId) } }, select: { id: true, name: true, branch: { select: { id: true, name: true, businessId: true } } } }),
        tx.branch.findMany({ where: { id: { in: rows.map((r) => r.targetBranchId) } }, select: { id: true, name: true, businessId: true } }),
      ]);
      const productOf = new Map(products.map((p) => [p.id, p]));
      const houseOf = new Map(warehouses.map((w) => [w.id, w]));
      const branchOf = new Map(targets.map((b) => [b.id, b]));
      return {
        from: range.fromDay,
        to: range.toDay,
        /** Dönemde çok sorunlu satır varsa yalnız en yeni günler okunur. */
        limited,
        items: rows.map(({ loss, ...r }) => {
          const house = houseOf.get(r.sourceWarehouseId)!;
          const target = branchOf.get(r.targetBranchId)!;
          // Gönderen şubeyi görmeyen, oradan öteki şubelere gidenlerin hepsini görmez: taraf söylenmez.
          const hidden = !ids.includes(house.branch.id);
          const origin = hidden ? null : r.origin;
          // Yolda ya da teslimde ise sorumlu alan şubedir; gerisinde önce gönderen bakar.
          const at = origin === 'ROUTE' ? target : house.branch;
          return {
            ...r,
            origin,
            others: { ...r.others, hidden },
            productName: productOf.get(r.productId)?.name ?? '',
            unit: productOf.get(r.productId)?.unit.abbreviation ?? '',
            source: { branchId: house.branch.id, branchName: house.branch.name, warehouseName: house.name },
            target: { branchId: target.id, branchName: target.name },
            lossAmount: loss,
            reasonLabel: r.reason ? labelText(REASON_LABEL[r.reason as keyof typeof REASON_LABEL]) : '',
            task: { branchId: at.id, allowed: access.coversBranch('TASK_MANAGE', { id: at.id, businessId: at.businessId }) },
          };
        }),
      };
    });
  }

  async exportDifferences(access: Access, q: DifferenceQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, READERS);
    const { items, range } = await this.db.run(access, (tx) => this.rows(tx, access, q, 5000));
    type Row = (typeof items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.transferDate },
      { header: t(lang, 'Belge no'), value: (r) => r.documentNo },
      { header: t(lang, 'Kaynak'), value: (r) => r.source },
      { header: t(lang, 'Hedef'), value: (r) => r.target },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün'), value: (r) => r.productName },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Gönderilen'), value: (r) => r.sent },
      { header: t(lang, 'Sayılan'), value: (r) => r.received },
      { header: t(lang, 'Hasarlı'), value: (r) => r.damaged },
      { header: t(lang, 'Fark'), value: (r) => r.difference },
      { header: t(lang, 'Neden'), value: (r) => (r.reasonLabel ? t(lang, r.reasonLabel) : r.reasonLabel) },
      { header: t(lang, 'Açıklama'), value: (r) => r.note ?? '' },
      { header: t(lang, 'Eksiğin akıbeti'), value: (r) => (r.shortageActionLabel ? t(lang, r.shortageActionLabel) : r.shortageActionLabel) },
      ...(items.length && items.every((r) => !r.seesCost) ? [] : [{ header: t(lang, 'Kayıp değeri (TL)'), value: (r: (typeof items)[number]) => tl(r.lossAmount) }]),
      { header: t(lang, 'Fotoğraf'), value: (r) => r.photoCount },
      { header: t(lang, 'Teslim alan'), value: (r) => r.receivedByName ?? '' },
    ];
    return exportFile(`transfer-farklari-${range.fromDay}_${range.toDay}`, 'Transfer farkları', q.format, columns, items, { from: range.fromDay, to: range.toDay }, lang);
  }
}
