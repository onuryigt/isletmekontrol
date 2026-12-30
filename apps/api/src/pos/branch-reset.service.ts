/**
 * Seçili ürünlerin şube farkları (şubenin fiyatı, satış durumu, istenirse KDV oranı) tek
 * işlemde merkeze döner; dönmeden önceki değerler saklanır ve geri alınabilir.
 *
 * - Kanal fiyatlarına ve personel puanına dokunulmaz.
 * - Seçilen şubelerden biri yetki dışıysa hiçbiri değişmez.
 * - Merkez fiyatı yayındadır; fiyat sürümü açık olsa da dönüş hemen geçerlidir
 *   (tek üründe "merkez fiyatına dön" ile aynı kural).
 * - Geri alma yalnız hâlâ merkez değerinde duran şubeleri eski değerine
 *   çevirir; sonradan elle değişenler atlanır ve bildirilir.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows, rowsOf, type ChangeRow } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { actorName } from '../stock/stock-common';
import { assertExpected, openBusiness, selectedIds } from './bulk-selection';
import { BranchResetDto, ResetPart, RESET_PARTS } from './catalog-bulk-edit.dto';
import { byItem } from './catalog-rows';
import { BRANCH_RESET, lockPriceBatches } from './catalog-d1b.service';
import { applyBranchPrices } from './catalog.service';
import { PosEventsService } from './events.service';
import { applyDuePrices } from './price-schedule';
import { PriceNote, pricedItems, PriceWriter } from './price-writer';

const PERM = 'POS_MANAGE';
const LONG = { timeoutMs: 60_000 };
/** Tek istekte dönecek en çok ürün × şube farkı. */
export const RESET_MAX = 50_000;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** Bir ürünün bir şubedeki eski değeri; yalnız merkeze dönen parça yazılır. */
interface ResetCell {
  branchId: string;
  price?: number;
  available?: false;
  taxRateBp?: number;
}
interface ResetEntry {
  itemId: string;
  name: string;
  branches: ResetCell[];
}
type Batch = { id: string; businessId: string; reason: string | null; entries: Prisma.JsonValue; createdByName: string | null; createdAt: Date };
const entriesOf = (b: { entries: Prisma.JsonValue }) => (Array.isArray(b.entries) ? b.entries : []) as unknown as ResetEntry[];
const branchesOf = (entries: ResetEntry[]) => [...new Set(entries.flatMap((e) => e.branches.map((c) => c.branchId)))];
const counts = (entries: ResetEntry[]) => {
  const cells = entries.flatMap((e) => e.branches);
  return { items: entries.length, cells: cells.length, prices: cells.filter((c) => c.price !== undefined).length, availability: cells.filter((c) => c.available === false).length, taxes: cells.filter((c) => c.taxRateBp !== undefined).length };
};

@Injectable()
export class PosBranchResetService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  /** Şubelerin hepsi yetki kapsamında olmalı; biri bile dışarıdaysa 403. */
  private async branches(tx: Tx, access: Access, businessId: string, ids?: string[]) {
    const open = await tx.branch.findMany({ where: { businessId, archivedAt: null, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, name: true, businessId: true } });
    if (ids && open.length !== ids.length) throw new NotFoundException('Şube bulunamadı.');
    if (!open.length || open.some((b) => !access.coversBranch(PERM, b))) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
    return open;
  }

  async reset(access: Access, dto: BranchResetDto, preview: boolean) {
    const { result, publish } = await this.db.run(access, async (tx) => {
      await openBusiness(tx, dto.businessId);
      const branches = await this.branches(tx, access, dto.businessId, dto.branchIds);
      const ids = await selectedIds(tx, access.accountId, dto);
      const parts: readonly ResetPart[] = dto.parts ?? RESET_PARTS.filter((p) => p !== 'TAX');
      if (!preview) await lockPriceBatches(tx, dto.businessId);
      // Zamanı gelmiş ileri tarihli fiyatlar önce uygulanır; yoksa dönüşten sonraki ilk okumada farkı geri getirirdi.
      await applyDuePrices(tx, access.accountId, dto.businessId);
      const items = await pricedItems(tx, { accountId: access.accountId, businessId: dto.businessId }, ids);
      const scope = new Set(branches.map((b) => b.id));
      const entries: ResetEntry[] = [];
      let taxesKept = 0;
      for (const i of items.values()) {
        const cells = i.prices.filter((p) => scope.has(p.branchId)).flatMap((p): ResetCell[] => {
          const price = parts.includes('PRICE') && p.price !== null ? { price: p.price } : {};
          const available = parts.includes('AVAILABLE') && !p.available ? { available: false as const } : {};
          const tax = parts.includes('TAX') && p.taxRateBp != null ? { taxRateBp: p.taxRateBp } : {};
          if (p.taxRateBp != null && !('taxRateBp' in tax)) taxesKept += 1;
          return 'price' in price || 'available' in available || 'taxRateBp' in tax ? [{ branchId: p.branchId, ...price, ...available, ...tax }] : [];
        });
        if (cells.length) entries.push({ itemId: i.id, name: i.name, branches: cells });
      }
      const n = counts(entries);
      if (n.cells > RESET_MAX) throw bad('POS_BULK_TOO_LARGE', tmsg('Tek seferde en çok {max} şube farkı döndürülür; seçimi daraltın.', { max: RESET_MAX }));
      const touched = new Set(branchesOf(entries));
      const result = { selected: items.size, changed: n.cells, unchangedItems: items.size - n.items, ...n, taxesKept, branches: branches.filter((b) => touched.has(b.id)).map((b) => ({ id: b.id, name: b.name, cells: entries.filter((e) => e.branches.some((c) => c.branchId === b.id)).length })) };
      if (preview) return { result: { ...result, batchId: null }, publish: [] as string[] };
      assertExpected(dto.expected, n.cells);
      if (!n.cells) return { result: { ...result, batchId: null }, publish: [] as string[] };
      const name = await actorName(tx, access);
      const priceReason = dto.reason || 'Şube farkı merkeze döndürüldü';
      await applyBranchPrices(tx, access, dto.businessId, entries.flatMap((e) => e.branches.map((c) => ({
        item: items.get(e.itemId)!,
        branchId: c.branchId,
        dto: { ...(c.price !== undefined ? { price: null, priceReason } : {}), ...(c.available === false ? { available: true } : {}), ...(c.taxRateBp !== undefined ? { taxRateBp: null } : {}) },
      }))), name);
      const batch = await tx.posPriceBatch.create({
        data: { accountId: access.accountId, businessId: dto.businessId, source: BRANCH_RESET, reason: dto.reason || null, entries: entries as unknown as Prisma.InputJsonValue, createdById: access.membershipId, createdByName: name },
        select: { id: true },
      });
      await audit(tx, access, { action: 'pos.branch_prices_reset', entityType: 'Business', entityId: dto.businessId, meta: { batchId: batch.id, ...n, branchIds: [...touched], ...changeRows(entries.flatMap((e) => e.branches.flatMap((c) => rowsOf({ item: e.name, branchId: c.branchId }, c, { ...('price' in c ? { price: null } : {}), ...('available' in c ? { available: true } : {}), ...('taxRateBp' in c ? { taxRateBp: null } : {}) })))) } });
      return { result: { ...result, batchId: batch.id as string | null }, publish: [...touched] };
    }, LONG);
    if (publish.length) this.events.publish(publish, { type: 'menu' });
    return result;
  }

  /** Geri alınabilecek son dönüş: bütün şubeleri çağıranın yetkisinde olan en yeni kayıt. */
  last(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await openBusiness(tx, businessId);
      const open = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
      const mine = new Set(open.filter((b) => access.coversBranch(PERM, b)).map((b) => b.id));
      if (!mine.size) throw new ForbiddenException('Bu işletmenin satış kataloğunu görme yetkiniz yok.');
      const rows: Batch[] = await tx.posPriceBatch.findMany({ where: { businessId, source: BRANCH_RESET, undoneAt: null }, orderBy: { createdAt: 'desc' }, take: 20 });
      const b = rows.find((r) => branchesOf(entriesOf(r)).every((id) => mine.has(id)));
      return { batch: b ? { id: b.id, reason: b.reason, createdByName: b.createdByName, createdAt: b.createdAt, ...counts(entriesOf(b)), branchIds: branchesOf(entriesOf(b)) } : null };
    });
  }

  async undo(access: Access, id: string, now = new Date()) {
    const { result, publish } = await this.db.run(access, async (tx) => {
      const b = await tx.posPriceBatch.findFirst({ where: { id, source: BRANCH_RESET } });
      if (!b) throw new NotFoundException('Toplu değişiklik bulunamadı.');
      const all = entriesOf(b);
      const touched = branchesOf(all);
      const live = await tx.branch.findMany({ where: { businessId: b.businessId, id: { in: touched } }, select: { id: true, businessId: true } });
      if (live.some((x) => !access.coversBranch(PERM, x))) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      await lockPriceBatches(tx, b.businessId);
      const claimed = await tx.posPriceBatch.updateMany({ where: { id, undoneAt: null }, data: { undoneAt: now } });
      if (!claimed.count) throw bad('POS_BATCH_UNDONE', tmsg('Bu toplu değişiklik zaten geri alındı.'));
      // Aynı şubeye sonradan yapılan dönüş önce geri alınır; yoksa eski değer yenisinin yerine geçerdi.
      const later = await tx.posPriceBatch.findMany({ where: { businessId: b.businessId, source: BRANCH_RESET, undoneAt: null, createdAt: { gt: b.createdAt } }, select: { entries: true } });
      if (later.some((l) => branchesOf(entriesOf(l)).some((x) => touched.includes(x)))) throw bad('POS_BATCH_NOT_LATEST', tmsg('Yalnız en son toplu değişiklik geri alınır.'));

      await applyDuePrices(tx, access.accountId, b.businessId, now);
      const scope = { accountId: access.accountId, businessId: b.businessId };
      const who = await actorName(tx, access);
      const items = await pricedItems(tx, scope, all.map((e) => e.itemId));
      const exists = new Set(live.map((x) => x.id));
      const w = await PriceWriter.open(tx, scope);
      const note: PriceNote = { reason: 'Toplu değişiklik geri alındı', at: now, tag: `undo-${b.id}` };
      const back: { itemId: string; branchId: string; dto: { available?: false; taxRateBp?: number } }[] = [];
      const skipped = new Set<string>();
      const rows: ChangeRow[] = [];
      let prices = 0;
      for (const e of all) {
        const item = items.get(e.itemId);
        for (const c of item ? e.branches.filter((x) => exists.has(x.branchId)) : []) {
          const cur = item!.prices.find((p) => p.branchId === c.branchId);
          if (c.price !== undefined) {
            if ((cur?.price ?? null) === null) {
              w.setBranch({ ...scope, changedById: access.membershipId, changedByName: who }, item!, c.branchId, c.price, note);
              rows.push({ item: item!.name, branchId: c.branchId, field: 'price', before: null, after: c.price });
              prices += 1;
            } else if (cur!.price !== c.price) skipped.add(item!.name);
          }
          const dto: (typeof back)[number]['dto'] = {};
          if (c.available === false && (cur?.available ?? true)) {
            dto.available = false;
            rows.push({ item: item!.name, branchId: c.branchId, field: 'available', before: true, after: false });
          }
          if (c.taxRateBp !== undefined) {
            if (cur?.taxRateBp == null) {
              dto.taxRateBp = c.taxRateBp;
              rows.push({ item: item!.name, branchId: c.branchId, field: 'taxRateBp', before: null, after: c.taxRateBp });
            } else if (cur.taxRateBp !== c.taxRateBp) skipped.add(item!.name);
          }
          if (Object.keys(dto).length) back.push({ itemId: e.itemId, branchId: c.branchId, dto });
        }
      }
      await w.flush();
      const availability = back.filter((c) => c.dto.available === false).length;
      const taxes = back.filter((c) => c.dto.taxRateBp !== undefined).length;
      if (back.length) {
        // Fiyatlar az önce yazıldı; satış durumu güncel satırın üstüne işlenir.
        const pricesOf = byItem(await tx.posMenuItemPrice.findMany({ where: { itemId: { in: back.map((c) => c.itemId) } }, select: { itemId: true, branchId: true, price: true, available: true, taxRateBp: true } }));
        await applyBranchPrices(tx, access, b.businessId, back.map((c) => ({ item: { ...items.get(c.itemId)!, prices: pricesOf(c.itemId) }, branchId: c.branchId, dto: c.dto })), who);
      }
      await tx.posPriceBatch.update({ where: { id }, data: { undoneByName: who } });
      await audit(tx, access, { action: 'pos.branch_prices_reset_undone', entityType: 'Business', entityId: b.businessId, meta: { batchId: id, prices, availability, taxes, skipped: skipped.size, ...changeRows(rows) } });
      return { result: { prices, availability, taxes, skipped: [...skipped] }, publish: touched };
    }, LONG);
    this.events.publish(publish, { type: 'menu' });
    return result;
  }
}
