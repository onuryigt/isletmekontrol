/**
 * POS-1b: satış kataloğunun toplu araçları.
 *
 * - İleri tarihli fiyat: ürüne (varsayılan ya da şube fiyatı) gelecekteki bir
 *   anda geçerli olacak fiyat; zamanı gelince `price-schedule.ts` uygular.
 * - Toplu fiyat/KDV: bütün kataloğun fiyat ve KDV'si tek istekte (hemen ya da
 *   ileri tarihle); fiyat değişiklikleri kendiliğinden raporlanır.
 * - Excel ile fiyat: dışa aktarılan listeyi düzenleyip geri yükleme. Dosya
 *   tarayıcıda okunur, satırlar gönderilir; önce ön izleme (`dryRun`), sonra
 *   uygulama. Hatalı satırlar satır numarasıyla raporlanır, geçerliler uygulanır.
 * - Fiyat geçmişi, iç barkod üretimi, ürün görseli.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional, PayloadTooLargeException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { actorName } from '../stock/stock-common';
import { buildXlsx } from '../timesheet/xlsx';
import { detectImage } from '../workforce/task-photo-storage';
import { barcodeOwner, imageKeyFor, imageUrlOf, internalBarcode, shortBarcode, MAX_ITEM_IMAGE_BYTES, priceCellToKurus, readImage, removeImage, saveImage, taxCellToBp } from './catalog-extras';
import { byItem } from './catalog-rows';
import { RECENT_DAYS, recentIncreases } from './recent-increases';
import { applyDuePrices } from './price-schedule';
import { PriceActor, PricedItem, pricedItems, PriceWriter, saveTaxRates } from './price-writer';
import { BulkPriceDto, PriceImportDto, PriceListQueryDto, SchedulePriceDto } from './pos.dto';
import { batchRows, lockPriceBatches, PriceBatchEntry, recordPriceBatch } from './catalog-d1b.service';
import { DraftLine, draftPrices, lockDrafting, priceVersioningOn } from './price-versions.service';
import { applyBranchPrices, effectivePrice } from './catalog.service';
import { PosEventsService } from './events.service';
import { ancestors, categoryPath, descendants, flattenTree, PATH_SEPARATOR } from './menu-tree';
import { codeKey } from './catalog-import.service';
import { tmsg } from '../i18n/msg';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImageUpload {
  buffer: Buffer;
  size: number;
}

type ImportStatus = 'change' | 'same' | 'error' | 'notFound';
export interface ImportRowResult {
  row: number;
  status: ImportStatus;
  itemId: string | null;
  name: string | null;
  oldPrice: number | null;
  newPrice: number | null;
  oldTaxRateBp: number | null;
  newTaxRateBp: number | null;
  message: string | null;
  /** M6: şube sütunlarından doğan değişiklikler. */
  branchChanges?: BranchImportChange[];
}

export interface BranchImportChange {
  branchId: string;
  branchName: string;
  oldPrice: number | null;
  newPrice: number | null;
  oldAvailable: boolean;
  newAvailable: boolean;
}

/** M6: "Evet"/"Hayır" hücresi; boş: değişmez, okunamazsa null. */
export function yesNoCell(v: unknown): boolean | null | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'boolean') return v;
  const t = String(v).trim().toLocaleLowerCase('tr');
  if (!t) return undefined;
  if (['evet', 'e', '1', 'true', 'var', 'açık', 'acik'].includes(t)) return true;
  if (['hayır', 'hayir', 'h', '0', 'false', 'yok', 'kapalı', 'kapali'].includes(t)) return false;
  return null;
}

@Injectable()
export class PosCatalogToolsService {
  constructor(
    private readonly db: PrismaService,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  /** İşletme bu hesapta mı (hesap ayrımı başka hesabın işletmesini göstermez). */
  private async ownBusiness(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  private async item(tx: Tx, id: string) {
    const item = await tx.posMenuItem.findUnique({ where: { id }, include: { prices: true } });
    if (!item) throw new NotFoundException('Ürün bulunamadı.');
    return item;
  }

  private async actor(tx: Tx, access: Access, businessId: string): Promise<PriceActor> {
    return { accountId: access.accountId, businessId, changedById: access.membershipId, changedByName: await actorName(tx, access) };
  }

  private future(at: string | null | undefined, now: Date): Date | null {
    if (!at) return null;
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) throw bad('POS_SCHEDULE_PAST', tmsg('Geçerli bir tarih ve saat girin.'));
    if (d.getTime() <= now.getTime()) throw bad('POS_SCHEDULE_PAST', tmsg('İleri tarihli fiyatın zamanı gelecekte olmalı.'));
    if (d.getTime() > now.getTime() + 366 * 24 * 3600_000) throw bad('POS_SCHEDULE_PAST', tmsg('İleri tarihli fiyat en çok bir yıl sonrası için girilir.'));
    return d;
  }

  /** Fiyat versiyonu açık mı; açıkken ileri tarih versiyonda seçilir. */
  private async versioning(tx: Tx, businessId: string, at: Date | null, pricesChange: boolean) {
    const on = await priceVersioningOn(tx, businessId);
    if (on && at && pricesChange) throw bad('POS_VERSION_DATE', tmsg('Fiyat versiyonu açıkken fiyatlar taslağa yazılır; yayın zamanını fiyat versiyonları sayfasında seçin.'));
    return on;
  }

  // ---- İleri tarihli fiyat ----

  schedulePrice(access: Access, itemId: string, dto: SchedulePriceDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const item = await this.item(tx, itemId);
      if (item.archivedAt) throw bad('POS_ITEM_ARCHIVED', tmsg('Arşivdeki ürüne fiyat girilmez.'));
      if (dto.branchId) {
        const branch = await tx.branch.findUnique({ where: { id: dto.branchId }, select: { id: true, businessId: true, archivedAt: true } });
        if (!branch || branch.businessId !== item.businessId || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
        if (!access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      } else this.assertBusiness(access, item.businessId);
      const at = this.future(dto.effectiveFrom, now)!;
      const clash = await tx.posMenuPriceSchedule.findFirst({ where: { itemId, branchId: dto.branchId ?? null, channel: null, effectiveFrom: at, appliedAt: null, cancelledAt: null }, select: { id: true } });
      if (clash) throw bad('POS_SCHEDULE_DUPLICATE', tmsg('Bu ürüne aynı an için bekleyen bir fiyat zaten var; önce onu iptal edin.'));
      const a = await this.actor(tx, access, item.businessId);
      const row = await tx.posMenuPriceSchedule.create({
        data: { accountId: access.accountId, businessId: item.businessId, itemId, branchId: dto.branchId ?? null, price: dto.price, effectiveFrom: at, reason: dto.reason?.trim() || null, createdById: a.changedById, createdByName: a.changedByName },
      });
      await audit(tx, access, { action: 'pos.price_scheduled', entityType: 'PosMenuItem', entityId: itemId, meta: { name: item.name, branchId: row.branchId, price: row.price, current: effectivePrice(item, item.prices.find((p) => p.branchId === row.branchId)).price, effectiveFrom: row.effectiveFrom } });
      return { id: row.id, branchId: row.branchId, price: row.price, effectiveFrom: row.effectiveFrom, reason: row.reason, createdByName: row.createdByName };
    });
  }

  cancelSchedule(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await tx.posMenuPriceSchedule.findUnique({ where: { id }, include: { item: { select: { name: true } } } });
      if (!s) throw new NotFoundException('İleri tarihli fiyat bulunamadı.');
      if (s.branchId) {
        const branch = await tx.branch.findUnique({ where: { id: s.branchId }, select: { id: true, businessId: true } });
        if (!branch || !access.coversBranch(PERM, branch)) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      } else this.assertBusiness(access, s.businessId);
      if (s.appliedAt) throw bad('POS_SCHEDULE_APPLIED', tmsg('Bu fiyat uygulandı; yeni bir fiyat girin.'));
      if (!s.cancelledAt) {
        await tx.posMenuPriceSchedule.update({ where: { id }, data: { cancelledAt: new Date() } });
        await audit(tx, access, { action: 'pos.price_schedule_cancelled', entityType: 'PosMenuItem', entityId: s.itemId, meta: { name: s.item.name, price: s.price, effectiveFrom: s.effectiveFrom } });
      }
      return { ok: true };
    });
  }

  // ---- Toplu fiyat ve KDV ----

  /** `preview`: aynı denetim ve aynı hesap, yazmadan; son 7 günde fiyatı artmış ürünler uyarı olarak döner. */
  bulkUpdate(access: Access, dto: BulkPriceDto, now = new Date(), preview = false) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.ownBusiness(tx, dto.businessId);
      const at = this.future(dto.effectiveFrom, now);
      await lockPriceBatches(tx, dto.businessId);
      await lockDrafting(tx, dto.businessId);
      await applyDuePrices(tx, access.accountId, dto.businessId, now);
      const ids = [...new Set(dto.items.map((i) => i.id))];
      if (ids.length !== dto.items.length) throw bad('POS_BULK_INVALID', tmsg('Bir ürün listede iki kez geçiyor.'));
      const byId = await pricedItems(tx, { accountId: access.accountId, businessId: dto.businessId }, ids);
      if (byId.size !== ids.length) throw bad('POS_BULK_INVALID', tmsg('Listede bu işletmeye ait olmayan ürün var.'));
      const a = await this.actor(tx, access, dto.businessId);
      const draft = await this.versioning(tx, dto.businessId, at, dto.items.some((x) => x.price !== undefined && x.price !== byId.get(x.id)!.price));
      const { entries, ...r } = await this.applyChanges(tx, access, a, dto.items.map((x) => ({ item: byId.get(x.id)!, price: x.price, taxRateBp: x.taxRateBp })), dto.priceReason?.trim() || null, at, now, draft, preview);
      if (preview) {
        const priced = dto.items.filter((x) => x.price !== undefined && x.price !== byId.get(x.id)!.price).map((x) => x.id);
        const { drafted, ...rest } = r;
        return { ...rest, batchId: null, ...(draft ? { priceDraft: true, drafted } : {}), recentDays: RECENT_DAYS, recentIncreases: await recentIncreases(tx, { accountId: access.accountId, businessId: dto.businessId }, priced, [], now) };
      }
      // D1b: geri alınabilmesi için önceki hâl saklanır.
      const batchId = await recordPriceBatch(tx, access, { businessId: dto.businessId, source: 'BULK', reason: dto.priceReason?.trim() || null, effectiveFrom: at, createdByName: a.changedByName, entries });
      await audit(tx, access, { action: 'pos.prices_bulk_updated', entityType: 'Business', entityId: dto.businessId, meta: { ...r, effectiveFrom: at, batchId, ...changeRows(batchRows(entries)) } });
      const { drafted, ...rest } = r;
      return { ...rest, batchId, ...(draft ? { priceDraft: true, drafted } : {}) };
    }, { timeoutMs: 60_000 });
  }

  /** Fiyat ve KDV değişikliklerini uygular; `at` verilirse fiyatı ileri tarihe yazar. */
  private async applyChanges(
    tx: Tx,
    access: Access,
    a: PriceActor,
    list: { item: PricedItem & { taxRateBp: number; fiscalTaxGroupId: string | null }; price?: number; taxRateBp?: number }[],
    reason: string | null,
    at: Date | null,
    now: Date,
    draft = false,
    preview = false,
  ) {
    let updated = 0;
    let scheduled = 0;
    let unchanged = 0;
    const entries: PriceBatchEntry[] = [];
    const taxes: { id: string; rate: number }[] = [];
    const drafts: DraftLine[] = [];
    const later: { itemId: string; price: number; entry: PriceBatchEntry }[] = [];
    const scope = { accountId: access.accountId, businessId: a.businessId };
    const w = await PriceWriter.open(tx, scope);
    const note = { reason, at: now, tag: `bulk-${now.getTime()}` };
    for (const { item, price, taxRateBp } of list) {
      const entry: PriceBatchEntry = { itemId: item.id, name: item.name, price: item.price, taxRateBp: item.taxRateBp };
      const newTax = taxRateBp !== undefined && taxRateBp !== item.taxRateBp;
      const newPrice = price !== undefined && price !== item.price;
      if (newTax) {
        if (item.fiscalTaxGroupId) throw bad('POS_TAX_GROUP', item.name + ' için KDV grubunu ürün formundan değiştirin.');
        taxes.push({ id: item.id, rate: taxRateBp });
        entry.newTaxRateBp = taxRateBp;
      }
      // Fiyat versiyonu açık: fiyat açık taslağa yazılır, geri alma kaydına girmez.
      if (newPrice && draft) drafts.push({ itemId: item.id, branchId: null, price, current: item.price });
      else if (newPrice) {
        entry.newPrice = price;
        if (at) later.push({ itemId: item.id, price, entry });
        else w.setDefault(a, item, price, note);
      }
      const touched = newTax || (newPrice && !draft && !at);
      if (touched) updated += 1;
      else if (!newPrice) unchanged += 1;
      if (touched || (newPrice && !draft)) entries.push(entry);
    }
    if (preview) return { updated, scheduled: later.length, unchanged, drafted: drafts.length, entries };
    await saveTaxRates(tx, scope, taxes, a.changedByName);
    if (drafts.length) await draftPrices(tx, access, a.businessId, drafts);
    await w.flush();
    if (at && later.length) {
      // Aynı an için bekleyen varsayılan fiyat varsa yenisi onun yerine geçer.
      const replaced = byItem(
        await tx.posMenuPriceSchedule.updateManyAndReturn({
          where: { itemId: { in: later.map((l) => l.itemId) }, branchId: null, channel: null, effectiveFrom: at, appliedAt: null, cancelledAt: null },
          data: { cancelledAt: now }, select: { id: true, itemId: true },
        }),
      );
      for (const l of later) {
        const ids = replaced(l.itemId).map((r) => r.id);
        if (ids.length) l.entry.replacedIds = ids;
        l.entry.scheduleId = randomUUID();
      }
      await tx.posMenuPriceSchedule.createMany({
        data: later.map((l) => ({ id: l.entry.scheduleId, ...scope, itemId: l.itemId, branchId: null, price: l.price, effectiveFrom: at, reason, createdById: a.changedById, createdByName: a.changedByName })),
      });
      scheduled = later.length;
    }
    return { updated, scheduled, unchanged, drafted: drafts.length, entries };
  }

  // ---- Excel ile fiyat ----

  exportPriceList(access: Access, q: PriceListQueryDto) {
    this.assertBusiness(access, q.businessId);
    return this.db.run(access, async (tx) => {
      const business = await this.ownBusiness(tx, q.businessId);
      await applyDuePrices(tx, access.accountId, q.businessId);
      const cats = await tx.posMenuCategory.findMany({ where: { businessId: q.businessId }, select: { id: true, name: true, parentId: true, sortOrder: true, archivedAt: true, showOnPos: true } });
      const catOf = new Map(cats.map((c) => [c.id, c]));
      // Seçilen kategorinin bütün alt ağacı (derin ağaçta torunlar da; yalnız doğrudan altlar değil).
      const scope = q.categoryId ? new Set([q.categoryId, ...descendants(cats, q.categoryId).map((c) => c.id)]) : null;
      // Ekran sırası: kategori ağacı sortOrder ile, üst ardından alt kategorileri.
      const treeOrder = new Map(flattenTree([...cats].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr'))).map((n, idx) => [n.category.id, idx]));
      const items = await tx.posMenuItem.findMany({
        where: { businessId: q.businessId, archivedAt: null, ...(scope ? { menuCategoryId: { in: [...scope] } } : {}) },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, code: true, barcode: true, price: true, taxRateBp: true, saleUnit: true, menuCategoryId: true, sortOrder: true, active: true },
      });
      // Tam yol: "Kök › Üst › Alt" (içe alma bu yolu yeniden kurar).
      const catName = (id: string | null) => (id && catOf.has(id) ? categoryPath(cats, id) : '');
      // Kategori sırasıyla (üst kategori, sonra alt kategorileri), kategori içinde ürün sırasıyla.
      const order = (id: string | null) => [id && treeOrder.has(id) ? treeOrder.get(id)! : Number.MAX_SAFE_INTEGER, 0];
      const rows = items
        .map((i, idx) => ({ i, idx, o: order(i.menuCategoryId) }))
        .sort((x, y) => x.o[0] - y.o[0] || x.o[1] - y.o[1] || x.idx - y.idx)
        .map(({ i }) => i);
      const columns: CsvColumn<(typeof rows)[number]>[] = [
        { header: 'Kimlik', value: (r) => r.id },
        { header: 'Kategori', value: (r) => catName(r.menuCategoryId) },
        { header: 'Ürün', value: (r) => r.name },
        { header: 'Kod', value: (r) => r.code },
        { header: 'Barkod', value: (r) => r.barcode },
        { header: 'Birim', value: (r) => (r.saleUnit === 'KG' ? 'kg' : r.saleUnit === 'LODGING' ? 'gece' : 'adet') },
        { header: 'Fiyat (TL)', value: (r) => r.price / 100 },
        { header: 'KDV (%)', value: (r) => r.taxRateBp / 100 },
      ];
      const base = `satis-fiyatlari-${slug(business.name)}`;
      await audit(tx, access, { action: 'pos.price_list_exported', entityType: 'Business', entityId: q.businessId, meta: { rows: rows.length, categoryId: q.categoryId ?? null } });
      if ((q.format ?? 'xlsx') === 'xlsx') {
        const cells = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as string | number | null))];
        // İçe alma ilk sayfayı kullanır. İkinci sayfada boş kategoriler de yer alır.
        const tree: (string | number | null)[][] = [['Üst kategori', 'Alt kategori', 'Ürün', 'Sıra', 'Durum', 'Kimlik']];
        const children = new Map<string | null, typeof items>();
        for (const i of rows) {
          const list = children.get(i.menuCategoryId) ?? [];
          list.push(i);
          children.set(i.menuCategoryId, list);
        }
        const add = (id: string | null, root: string, sub: string) => {
          for (const i of children.get(id) ?? []) tree.push([root, sub, i.name, i.sortOrder, i.active ? 'Satışta' : 'Kapalı', i.id]);
        };
        for (const c of cats.filter(c => !scope || scope.has(c.id)).sort((a, b) => {
          const x = order(a.id), y = order(b.id);
          return x[0] - y[0] || x[1] - y[1];
        })) {
          // Kök kategori ve altındaki yol (derin ağaçta "Alt › Alt2").
          const chain = [...ancestors(cats, c.id), c];
          const root = chain[0].name;
          const sub = chain.slice(1).map((x) => x.name).join(PATH_SEPARATOR);
          tree.push([root, sub, null, c.sortOrder, c.archivedAt ? 'Arşivde' : c.showOnPos ? 'Görünür' : 'Gizli', c.id]);
          add(c.id, root, sub);
        }
        if (!scope) add(null, 'Kategorisiz', '');
        return { filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([{ name: 'Fiyatlar', rows: cells, widths: [38, 24, 36, 10, 16, 8, 12, 8] }, { name: 'Katalog', rows: tree, widths: [28, 28, 36, 10, 16, 38] }]) as Buffer | string };
      }
      return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows) as Buffer | string };
    });
  }

  importPrices(access: Access, dto: PriceImportDto, now = new Date()) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await this.ownBusiness(tx, dto.businessId);
      const at = this.future(dto.effectiveFrom, now);
      if (!dto.dryRun) {
        await lockPriceBatches(tx, dto.businessId);
        await lockDrafting(tx, dto.businessId);
      }
      await applyDuePrices(tx, access.accountId, dto.businessId, now);
      const rows = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, archivedAt: null } });
      const [prices, barcodes] = await Promise.all([
        tx.posMenuItemPrice.findMany({ where: { itemId: { in: rows.map((i) => i.id) } } }),
        tx.posMenuItemBarcode.findMany({ where: { businessId: dto.businessId }, select: { itemId: true, barcode: true } }),
      ]);
      const [pricesOf, barcodesOf] = [byItem(prices), byItem(barcodes)];
      const items = rows.map((i) => ({ ...i, prices: pricesOf(i.id), barcodes: barcodesOf(i.id) }));
      const byId = new Map(items.map((i) => [i.id, i]));
      // M6: şube sütunları yalnız yetkili olunan açık şubelere yazılır.
      const branchRows = dto.rows.some((r) => r.branches?.length) ? await tx.branch.findMany({ where: { businessId: dto.businessId, archivedAt: null }, select: { id: true, name: true, businessId: true } }) : [];
      const branchOf = new Map(branchRows.map((b) => [b.id, b]));
      const branchChanges: { item: (typeof items)[number]; branchId: string; price?: number | null; available?: boolean }[] = [];
      const byCode = new Map<string, (typeof items)[number]>();
      const byBarcode = new Map<string, (typeof items)[number]>();
      const byName = new Map<string, (typeof items)[number][]>();
      for (const i of items) {
        if (i.code) byCode.set(codeKey(i.code), i);
        if (i.barcode) byBarcode.set(i.barcode, i);
        for (const b of i.barcodes) byBarcode.set(b.barcode, i);
        const k = i.name.trim().toLocaleLowerCase('tr');
        byName.set(k, [...(byName.get(k) ?? []), i]);
      }
      const seen = new Map<string, number>();
      const results: ImportRowResult[] = [];
      const changes: { item: (typeof items)[number]; price?: number; taxRateBp?: number }[] = [];
      for (const r of dto.rows) {
        const out: ImportRowResult = { row: r.row, status: 'error', itemId: null, name: r.name?.trim() || null, oldPrice: null, newPrice: null, oldTaxRateBp: null, newTaxRateBp: null, message: null };
        results.push(out);
        const id = r.id?.trim();
        let item: (typeof items)[number] | undefined;
        if (id && UUID_RE.test(id)) item = byId.get(id.toLowerCase());
        if (!item && r.code?.trim()) item = byCode.get(codeKey(r.code.trim()));
        if (!item && r.barcode?.trim()) item = byBarcode.get(r.barcode.trim());
        if (!item && r.name?.trim()) {
          const hits = byName.get(r.name.trim().toLocaleLowerCase('tr')) ?? [];
          if (hits.length > 1) {
            out.message = 'Bu adla birden çok ürün var; Kimlik, Kod ya da Barkod sütununu doldurun.';
            continue;
          }
          item = hits[0];
        }
        if (!item) {
          if (id || r.code?.trim() || r.barcode?.trim() || r.name?.trim()) {
            out.status = 'notFound';
            out.message = 'Katalogda eşleşen ürün yok.';
          } else out.message = 'Satırda ürünü tanıtan bir alan yok (Kimlik, Kod, Barkod ya da Ürün).';
          continue;
        }
        out.itemId = item.id;
        out.name = item.name;
        out.oldPrice = item.price;
        out.oldTaxRateBp = item.taxRateBp;
        const dup = seen.get(item.id);
        if (dup !== undefined) {
          out.message = `Bu ürün ${dup}. satırda da var.`;
          continue;
        }
        seen.set(item.id, r.row);
        const price = priceCellToKurus(r.price);
        const tax = taxCellToBp(r.taxPercent);
        if (price === null) {
          out.message = `Fiyat okunamadı: "${String(r.price)}". Örnek: 45,50`;
          continue;
        }
        if (tax === null) {
          out.message = `KDV okunamadı: "${String(r.taxPercent)}". Örnek: 10`;
          continue;
        }
        if (item.fiscalTaxGroupId && tax !== undefined && tax !== item.taxRateBp) {
          out.message = 'KDV grubunu ürün formundan değiştirin.';
          continue;
        }
        // M6: şube sütunları (dışa aktarılan dosyanın geri yüklenmesi).
        const rowBranches: typeof branchChanges = [];
        let branchProblem: string | null = null;
        for (const cellRow of r.branches ?? []) {
          const b = branchOf.get(cellRow.branchId);
          if (!b) { branchProblem = 'Dosyadaki bir şube bulunamadı ya da arşivde.'; break; }
          const prev = item.prices.find((p) => p.branchId === b.id);
          const bp = cellRow.price === undefined ? undefined : cellRow.price === null || String(cellRow.price).trim() === '' ? null : priceCellToKurus(cellRow.price);
          if (bp !== undefined && bp !== null && Number.isNaN(bp)) { branchProblem = `${b.name} fiyatı okunamadı.`; break; }
          if (bp === null && cellRow.price !== null && String(cellRow.price ?? '').trim() !== '') { branchProblem = `${b.name} fiyatı okunamadı: "${String(cellRow.price)}".`; break; }
          const av = yesNoCell(cellRow.available);
          if (av === null) { branchProblem = `${b.name} satış durumu okunamadı: "${String(cellRow.available)}" (Evet ya da Hayır).`; break; }
          const priceChange = bp !== undefined && bp !== (prev?.price ?? null);
          const availChange = av !== undefined && av !== (prev?.available ?? true);
          if (!priceChange && !availChange) continue;
          if (!access.coversBranch(PERM, b)) { branchProblem = `${b.name} şubesinin fiyatlarını değiştirme yetkiniz yok.`; break; }
          rowBranches.push({ item, branchId: b.id, ...(priceChange ? { price: bp } : {}), ...(availChange ? { available: av } : {}) });
        }
        if (branchProblem) {
          out.message = branchProblem;
          continue;
        }
        if (rowBranches.length && at) {
          out.message = 'Şube sütunları ileri tarihle uygulanmaz; tarihi boşaltın ya da şube sütunlarını silin.';
          continue;
        }
        out.newPrice = price ?? item.price;
        out.newTaxRateBp = tax ?? item.taxRateBp;
        if (rowBranches.length) {
          out.branchChanges = rowBranches.map((c) => {
            const prev = item.prices.find((p) => p.branchId === c.branchId);
            return { branchId: c.branchId, branchName: branchOf.get(c.branchId)!.name, oldPrice: prev?.price ?? null, newPrice: c.price !== undefined ? c.price : (prev?.price ?? null), oldAvailable: prev?.available ?? true, newAvailable: c.available ?? prev?.available ?? true };
          });
        }
        const change = { item, ...(price !== undefined && price !== item.price ? { price } : {}), ...(tax !== undefined && tax !== item.taxRateBp ? { taxRateBp: tax } : {}) };
        if (change.price === undefined && change.taxRateBp === undefined && !rowBranches.length) {
          out.status = 'same';
          continue;
        }
        out.status = 'change';
        if (change.price !== undefined || change.taxRateBp !== undefined) changes.push(change);
        branchChanges.push(...rowBranches);
      }
      const summary = {
        changes: results.filter((x) => x.status === 'change').length,
        same: results.filter((x) => x.status === 'same').length,
        errors: results.filter((x) => x.status === 'error').length,
        notFound: results.filter((x) => x.status === 'notFound').length,
      };
      const draft = await this.versioning(tx, dto.businessId, at, changes.some((c) => c.price !== undefined));
      if (dto.dryRun) {
        const recent = await recentIncreases(tx, { accountId: access.accountId, businessId: dto.businessId }, changes.filter((c) => c.price !== undefined).map((c) => c.item.id), branchChanges.filter((c) => typeof c.price === 'number').map((c) => ({ itemId: c.item.id, branchId: c.branchId })), now);
        return { summary, rows: results, applied: 0, ...(draft ? { priceDraft: true } : {}), recentDays: RECENT_DAYS, recentIncreases: recent };
      }
      const a = await this.actor(tx, access, dto.businessId);
      const reason = dto.priceReason?.trim() || 'Excel ile fiyat';
      const scope = { accountId: access.accountId, businessId: dto.businessId };
      // Satırlar eşlenirken kaydedilen fiyat ezilmesin: değişecek ürünler kilitlenip yeniden okunur.
      const latest = await pricedItems(tx, scope, [...changes, ...branchChanges].map((c) => c.item.id));
      const current = (rows: typeof latest, id: string) => {
        const item = rows.get(id);
        if (!item) throw new NotFoundException('Kayıt bulunamadı.');
        return item;
      };
      const { entries, ...r } = await this.applyChanges(tx, access, a, changes.map((c) => ({ ...c, item: current(latest, c.item.id) })), reason, at, now, draft);
      // M6: şube fiyatı ve satış durumu (ürün kartındaki şube fiyatıyla aynı kural: versiyon açıksa fiyat taslağa).
      const branchApplied = branchChanges.length;
      if (branchApplied) {
        const fresh = await pricedItems(tx, scope, branchChanges.map((c) => c.item.id));
        const done = await applyBranchPrices(
          tx,
          access,
          dto.businessId,
          branchChanges.map(({ item, branchId, price, available }) => ({
            item: current(fresh, item.id),
            branchId,
            dto: { ...(price !== undefined ? { price } : {}), ...(available !== undefined ? { available } : {}), priceReason: reason },
          })),
          a.changedByName ?? (await actorName(tx, access)),
        );
        // Geri alma kaydı: gerçekten yazılan alanlar (taslağa giden fiyat yazılmamıştır).
        const entryOf = new Map(entries.map((e) => [e.itemId, e]));
        const oldOf = new Map<string, { price: number | null; available: boolean }>([...fresh.values()].flatMap((i) => i.prices.map((p) => [`${i.id}:${p.branchId}`, { price: p.price, available: p.available }] as const)));
        branchChanges.forEach(({ item, branchId }, i) => {
          const key = `${item.id}:${branchId}`;
          const old = oldOf.get(key) ?? { price: null, available: true };
          const { price, available } = done[i];
          if (price === old.price && available === old.available) return;
          oldOf.set(key, { price, available });
          let entry = entryOf.get(item.id);
          if (!entry) {
            const now = current(fresh, item.id);
            entry = { itemId: item.id, name: now.name, price: now.price, taxRateBp: now.taxRateBp };
            entryOf.set(item.id, entry);
            entries.push(entry);
          }
          (entry.branches ??= []).push({
            branchId,
            ...(price !== old.price ? { price: { from: old.price, to: price } } : {}),
            ...(available !== old.available ? { available: { from: old.available, to: available } } : {}),
          });
        });
        this.events?.publish([...new Set(branchChanges.map((c) => c.branchId))], { type: 'menu' });
      }
      // D1b: geri alınabilmesi için önceki hâl saklanır.
      const batchId = await recordPriceBatch(tx, access, { businessId: dto.businessId, source: 'IMPORT', reason, effectiveFrom: at, createdByName: a.changedByName, entries });
      await audit(tx, access, { action: 'pos.prices_imported', entityType: 'Business', entityId: dto.businessId, meta: { ...summary, ...r, effectiveFrom: at, batchId, ...(branchApplied ? { branchApplied } : {}), ...changeRows(batchRows(entries)) } });
      return { summary, rows: results, applied: r.updated + r.scheduled + r.drafted + branchApplied, branchApplied, batchId, ...(draft ? { priceDraft: true, drafted: r.drafted } : {}) };
    }, { timeoutMs: 60_000 });
  }

  // ---- Fiyat geçmişi ----

  priceHistory(access: Access, itemId: string) {
    return this.db.run(access, async (tx) => {
      const item = await this.item(tx, itemId);
      const branches = await tx.branch.findMany({ where: { businessId: item.businessId }, select: { id: true, name: true, businessId: true } });
      const visible = branches.filter((b) => access.coversBranch(PERM, b));
      if (!access.coversBusiness(PERM, item.businessId) && !visible.length) throw new ForbiddenException('Bu ürünün fiyatlarını görme yetkiniz yok.');
      const nameOf = new Map(branches.map((b) => [b.id, b.name]));
      const rows = await tx.salePriceChange.findMany({
        where: { businessId: item.businessId, branchId: { in: visible.map((b) => b.id) }, externalId: { startsWith: `pos:${item.id}:` } },
        orderBy: [{ changedAt: 'desc' }, { createdAt: 'desc' }],
        take: 100,
      });
      return {
        changes: rows.map((r) => ({ id: r.id, branchId: r.branchId, branchName: nameOf.get(r.branchId) ?? null, oldPrice: r.oldPrice, newPrice: r.newPrice, reason: r.reason, changedByName: r.changedByName, changedAt: r.changedAt })),
      };
    });
  }

  // ---- İç barkod ----

  generateBarcode(access: Access, businessId: string, format: 'EAN13' | 'S10' = 'EAN13') {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await this.ownBusiness(tx, businessId);
      for (let i = 0; i < 20; i++) {
        const code = format === 'S10' ? shortBarcode() : internalBarcode();
        if (!(await barcodeOwner(tx, businessId, code, null))) return { barcode: code };
      }
      throw new BadRequestException('Boş bir iç barkod bulunamadı; yeniden deneyin.');
    });
  }

  // ---- Ürün görseli ----

  async setImage(access: Access, itemId: string, file: ImageUpload | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Görsel seçin.');
    if (file.size > MAX_ITEM_IMAGE_BYTES || file.buffer.length > MAX_ITEM_IMAGE_BYTES) {
      throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Ürün görseli en fazla 2 MB olabilir.' });
    }
    const image = detectImage(file.buffer);
    if (!image) throw bad('PHOTO_TYPE', tmsg('Yalnızca JPEG, PNG ya da WebP görsel yüklenebilir.'));
    const key = imageKeyFor(access.accountId, randomUUID(), image.ext);
    // Önce yetki ve ürün denetlenir, dosya sonra yazılır.
    const before = await this.db.run(access, async (tx) => {
      const item = await this.item(tx, itemId);
      this.assertBusiness(access, item.businessId);
      return item;
    });
    await saveImage(key, file.buffer);
    let old: string | null = null;
    try {
      await this.db.run(access, async (tx) => {
        const now = await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { imageKey: true } });
        old = now?.imageKey ?? null;
        await tx.posMenuItem.update({ where: { id: itemId }, data: { imageKey: key } });
        await audit(tx, access, { action: 'pos.item_image_set', entityType: 'PosMenuItem', entityId: itemId, meta: { name: before.name } });
      });
    } catch (e) {
      await removeImage(key);
      throw e;
    }
    await removeImage(old);
    return { imageUrl: imageUrlOf(key) };
  }

  async removeItemImage(access: Access, itemId: string) {
    const old = await this.db.run(access, async (tx) => {
      const item = await this.item(tx, itemId);
      this.assertBusiness(access, item.businessId);
      if (!item.imageKey) return null;
      await tx.posMenuItem.update({ where: { id: itemId }, data: { imageKey: null } });
      await audit(tx, access, { action: 'pos.item_image_removed', entityType: 'PosMenuItem', entityId: itemId, meta: { name: item.name } });
      return item.imageKey;
    });
    await removeImage(old);
    return { imageUrl: null };
  }

  /** Herkese açık görsel: adres hesabın ve dosyanın tahmin edilemeyen kimliklerini taşır. */
  async imageFile(accountId: string, file: string) {
    const m = /^([0-9a-f-]{36})\.(jpg|png|webp)$/i.exec(file);
    if (!UUID_RE.test(accountId) || !m || !UUID_RE.test(m[1])) throw new NotFoundException('Görsel bulunamadı.');
    try {
      const data = await readImage(`pos-items/${accountId.toLowerCase()}/${m[1].toLowerCase()}.${m[2].toLowerCase()}`);
      const mime = m[2].toLowerCase() === 'png' ? 'image/png' : m[2].toLowerCase() === 'webp' ? 'image/webp' : 'image/jpeg';
      return { data, mime };
    } catch {
      throw new NotFoundException('Görsel bulunamadı.');
    }
  }
}

function slug(name: string) {
  const s = name
    .toLocaleLowerCase('tr')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, 40) || 'katalog';
}
