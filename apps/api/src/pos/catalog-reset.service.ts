/**
 * Katalogu temizleme ("deneme verisini sil"): kurulum asistanı, Excel içe
 * aktarma ya da denemeyle doldurulmuş satış kataloğunu boşaltıp temiz
 * başlamak için.
 *
 * Kural: hiçbir satış, adisyon ya da rapor kaydı silinmez.
 * - Satış geçmişi (satış satırında ürün anahtarı, kapanmış/iptal adisyon
 *   satırı), etiket ya da personel puanı kaydı olan ürün arşivlenir.
 * - Reçetesi (stok bağı) olan ürün arşivlenir: reçete ürün anahtarıyla
 *   bağlıdır ve stok tarafına dokunulmaz.
 * - Seçeneği satılmış ya da reçeteye bağlanmış seçim grubu, adisyonda
 *   kullanılmış menü bölümü ve arşivde ürünü kalan kategori arşivlenir.
 * - Geri kalan her şey kalıcı silinir; fiyat versiyonu taslakları ve
 *   zamanlanmış versiyonlar atılır.
 * Açık adisyonda kullanılan ürün varsa işlem reddedilir (409).
 *
 * Yetki: katalog yönetimi (POS_MANAGE) işletmenin tamamında (genel merkez
 * kapsamı) ve işletme sahibi ya da işletme yöneticisi rolü.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CATALOG_RESET_CONFIRM } from './catalog-reset.dto';
import { PosEventsService } from './events.service';
import { trackMenu } from './menu-changes';
import { tmsg } from '../i18n/msg';
import { actorName } from '../stock/stock-common';
import { removeStockOuts } from './stock-out-locks';

const PERM = 'POS_MANAGE';
/** Sahip dışında temizleme yapabilen rol şablonları. */
const MANAGER_TEMPLATES = new Set(['OWNER', 'BUSINESS_MANAGER']);

export interface ResetCount {
  /** Toplam kayıt (arşivdekiler dahil). */
  total: number;
  /** Kalıcı silinecek. */
  remove: number;
  /** Arşive alınacak (şu an etkin olan). */
  archive: number;
  /** Zaten arşivde; bağı olduğu için arşivde kalacak. */
  keptArchived: number;
}

export interface CatalogResetPlan {
  categories: ResetCount;
  items: ResetCount & { withSales: number; withRecipe: number };
  optionGroups: ResetCount & { withSales: number; withRecipe: number };
  setSlots: ResetCount & { withSales: number };
  priceVersions: { drafts: number; scheduled: number };
  /** Açık adisyonda kullanılan ürün sayısı; 0 değilse temizleme yapılamaz. */
  openTicketItems: number;
  openTickets: number;
  /** Silinecek ya da arşivlenecek hiçbir şey yok. */
  empty: boolean;
}

interface Detail {
  plan: CatalogResetPlan;
  removeItemIds: string[];
  archiveItemIds: string[];
  removeCategoryIds: string[];
  archiveCategoryIds: string[];
  removeGroupIds: string[];
  archiveGroupIds: string[];
  removeOptionIds: string[];
  removeSlotIds: string[];
  archiveSlotIds: string[];
  versionIds: string[];
}

const count = (rows: { archivedAt: Date | null }[], keep: (i: number) => boolean): ResetCount => {
  let remove = 0;
  let archive = 0;
  let keptArchived = 0;
  rows.forEach((r, i) => {
    if (!keep(i)) remove++;
    else if (r.archivedAt) keptArchived++;
    else archive++;
  });
  return { total: rows.length, remove, archive, keptArchived };
};

export function confirmOk(text: string | undefined | null): boolean {
  const t = (text ?? '').trim().toLocaleUpperCase('tr-TR');
  return t === CATALOG_RESET_CONFIRM || t === 'TEMIZLE';
}

@Injectable()
export class PosCatalogResetService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  /** Önizleme: neyin silinip neyin arşivleneceği, sayılarla. Hiçbir şey yazmaz. */
  preview(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.guard(tx, access, businessId);
      return (await this.plan(tx, businessId)).plan;
    });
  }

  async reset(access: Access, businessId: string, confirm: string) {
    if (!confirmOk(confirm)) throw new BadRequestException({ statusCode: 400, code: 'POS_RESET_CONFIRM', message: tmsg('Onaylamak için kutuya {CATALOG_RESET_CONFIRM} yazın.', { CATALOG_RESET_CONFIRM }) });
    const { plan, branchIds } = await this.db.run(access, async (tx) => {
      await this.guard(tx, access, businessId);
      // İşletme kilidi: aynı anda iki temizleme, katalog yazımı ya da fiyat versiyonu işlemi çakışmasın.
      await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR UPDATE`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-price-versions:' + businessId}, 0))`;
      const d = await this.plan(tx, businessId);
      if (d.plan.openTicketItems > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'POS_RESET_OPEN_TICKETS',
          message: tmsg('{openTickets} açık adisyonda katalogdaki {openTicketItems} ürün kullanılıyor. Adisyonlar kapanınca yeniden deneyin.', { openTickets: d.plan.openTickets, openTicketItems: d.plan.openTicketItems }),
          openTickets: d.plan.openTickets,
        });
      }
      const now = new Date();
      await trackMenu(tx, { accountId: access.accountId, businessId }, { id: access.membershipId, name: await actorName(tx, access) }, [...d.archiveItemIds, ...d.removeItemIds], () => this.apply(tx, access.accountId, businessId, d, now));
      const p = d.plan;
      await audit(tx, access, {
        action: 'pos.catalog_reset',
        entityType: 'Business',
        entityId: businessId,
        meta: {
          categories: { removed: p.categories.remove, archived: p.categories.archive },
          items: { removed: p.items.remove, archived: p.items.archive, withSales: p.items.withSales, withRecipe: p.items.withRecipe },
          optionGroups: { removed: p.optionGroups.remove, archived: p.optionGroups.archive },
          setSlots: { removed: p.setSlots.remove, archived: p.setSlots.archive },
          priceVersions: { removed: p.priceVersions.drafts + p.priceVersions.scheduled },
        },
      });
      const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true } });
      return { plan: p, branchIds: branches.map((b) => b.id) };
    });
    // Terminallere menü değişti bildirimi (katalog yayınıyla aynı olay).
    if (!plan.empty && branchIds.length) this.events.publish(branchIds, { type: 'menu' });
    return { ...plan, done: true };
  }

  /** İzin: işletmenin tamamında katalog yönetimi + sahip ya da işletme yöneticisi. */
  private async guard(tx: Tx, access: Access, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Kataloğu temizlemek için işletmenin tamamında katalog yönetimi yetkisi gerekir.');
    if (access.isOwner || access.scopeOf(PERM) === 'ACCOUNT') return;
    const role = await tx.role.findUnique({ where: { id: access.roleId }, select: { templateKey: true, isOwner: true } });
    if (!role || !(role.isOwner || (role.templateKey && MANAGER_TEMPLATES.has(role.templateKey)))) {
      throw new ForbiddenException('Kataloğu yalnız işletme sahibi ya da işletme yöneticisi temizleyebilir.');
    }
  }

  private async plan(tx: Tx, businessId: string): Promise<Detail> {
    const [categories, items, groups, slots, versions] = await Promise.all([
      tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, parentId: true, archivedAt: true } }),
      tx.posMenuItem.findMany({ where: { businessId }, select: { id: true, productKey: true, menuCategoryId: true, archivedAt: true } }),
      tx.posOptionGroup.findMany({ where: { businessId }, select: { id: true, archivedAt: true, options: { select: { id: true, saleKey: true } } } }),
      tx.posSetMenuSlot.findMany({ where: { businessId }, select: { id: true, archivedAt: true } }),
      tx.posPriceVersion.findMany({ where: { businessId, status: { in: ['DRAFT', 'SCHEDULED'] } }, select: { id: true, status: true } }),
    ]);
    const keys = items.map((i) => i.productKey);
    const saleKeys = groups.flatMap((g) => g.options.map((o) => o.saleKey));

    // Satış geçmişi: satış satırı (ürün anahtarıyla) ve kapanmış adisyon satırları.
    const soldKeys = new Set<string>();
    if (keys.length) {
      const rows = await tx.$queryRaw<{ key: string }[]>`
        SELECT DISTINCT si.product_key AS key FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.business_id = ${businessId}::uuid AND si.product_key IN (${Prisma.join(keys)})`;
      rows.forEach((r) => soldKeys.add(r.key));
      if (saleKeys.length) {
        const opt = await tx.$queryRaw<{ key: string }[]>`
          SELECT DISTINCT si.product_key AS key FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE s.business_id = ${businessId}::uuid AND si.product_key IN (${Prisma.join(saleKeys)})`;
        opt.forEach((r) => soldKeys.add(r.key));
      }
    }
    const lines = await tx.$queryRaw<{ item: string | null; option: string | null; slot: string | null; open: boolean; ticket: string }[]>`
      SELECT DISTINCT l.menu_item_id AS item, l.option_id AS option, l.slot_id AS slot, (t.status = 'OPEN' AND l.removed_at IS NULL) AS open, t.id AS ticket
      FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id
      WHERE t.business_id = ${businessId}::uuid AND (l.menu_item_id IS NOT NULL OR l.option_id IS NOT NULL OR l.slot_id IS NOT NULL)`;
    const ticketItems = new Set<string>();
    const ticketOptions = new Set<string>();
    const ticketSlots = new Set<string>();
    const openItems = new Set<string>();
    const openTickets = new Set<string>();
    const itemIds = new Set(items.map((i) => i.id));
    for (const l of lines) {
      if (l.open) {
        if (l.item && itemIds.has(l.item)) {
          openItems.add(l.item);
          openTickets.add(l.ticket);
        }
        continue;
      }
      if (l.item) ticketItems.add(l.item);
      if (l.option) ticketOptions.add(l.option);
      if (l.slot) ticketSlots.add(l.slot);
    }
    // Başka kalıcı kayıtlar: etiket basımı ve personel puanı geçmişi.
    const logged = new Set<string>();
    if (items.length) {
      const ids = items.map((i) => i.id);
      const [labels, points] = await Promise.all([
        tx.posLabelPrint.findMany({ where: { businessId, menuItemId: { in: ids } }, select: { menuItemId: true }, distinct: ['menuItemId'] }),
        tx.posStaffPointLog.findMany({ where: { businessId, menuItemId: { in: ids } }, select: { menuItemId: true }, distinct: ['menuItemId'] }),
      ]);
      [...labels, ...points].forEach((r) => logged.add(r.menuItemId));
    }
    // Reçete (stok) bağı.
    const recipeKeys = new Set<string>();
    if (keys.length) {
      const r = await tx.stockRecipe.findMany({ where: { businessId, productKey: { in: keys }, archivedAt: null }, select: { productKey: true } });
      r.forEach((x) => x.productKey && recipeKeys.add(x.productKey));
    }
    const recipeOptionKeys = new Set<string>();
    if (saleKeys.length) {
      const r = await tx.stockRecipeOption.findMany({ where: { saleKey: { in: saleKeys }, recipe: { businessId, archivedAt: null } }, select: { saleKey: true } });
      r.forEach((x) => x.saleKey && recipeOptionKeys.add(x.saleKey));
    }

    const itemSold = items.map((i) => soldKeys.has(i.productKey) || ticketItems.has(i.id) || logged.has(i.id));
    const itemRecipe = items.map((i) => recipeKeys.has(i.productKey));
    const itemKeep = (k: number) => itemSold[k] || itemRecipe[k];
    const groupSold = groups.map((g) => g.options.some((o) => ticketOptions.has(o.id) || soldKeys.has(o.saleKey)));
    const groupRecipe = groups.map((g) => g.options.some((o) => recipeOptionKeys.has(o.saleKey)));
    const groupKeep = (k: number) => groupSold[k] || groupRecipe[k];
    const slotSold = slots.map((s) => ticketSlots.has(s.id));

    // Kategori: arşivde kalan ürünü ya da arşivde kalan alt kategorisi varsa arşivlenir.
    const keptCats = new Set<string>();
    items.forEach((i, k) => itemKeep(k) && i.menuCategoryId && keptCats.add(i.menuCategoryId));
    const parent = new Map(categories.map((c) => [c.id, c.parentId]));
    for (const id of [...keptCats]) {
      let p = parent.get(id);
      for (let guard = 0; p && guard < 10; guard++) {
        keptCats.add(p);
        p = parent.get(p);
      }
    }

    const pick = <T extends { id: string; archivedAt: Date | null }>(rows: T[], keep: (i: number) => boolean) => ({
      remove: rows.filter((_, i) => !keep(i)).map((r) => r.id),
      archive: rows.filter((r, i) => keep(i) && !r.archivedAt).map((r) => r.id),
    });
    const it = pick(items, itemKeep);
    const ca = pick(categories, (i) => keptCats.has(categories[i].id));
    const gr = pick(groups, groupKeep);
    const sl = pick(slots, (i) => slotSold[i]);
    const removeGroupSet = new Set(gr.remove);

    const plan: CatalogResetPlan = {
      categories: count(categories, (i) => keptCats.has(categories[i].id)),
      items: { ...count(items, itemKeep), withSales: itemSold.filter(Boolean).length, withRecipe: itemRecipe.filter(Boolean).length },
      optionGroups: { ...count(groups, groupKeep), withSales: groupSold.filter(Boolean).length, withRecipe: groupRecipe.filter(Boolean).length },
      setSlots: { ...count(slots, (i) => slotSold[i]), withSales: slotSold.filter(Boolean).length },
      priceVersions: { drafts: versions.filter((v) => v.status === 'DRAFT').length, scheduled: versions.filter((v) => v.status === 'SCHEDULED').length },
      openTicketItems: openItems.size,
      openTickets: openTickets.size,
      empty: false,
    };
    plan.empty = [plan.categories, plan.items, plan.optionGroups, plan.setSlots].every((c) => c.remove === 0 && c.archive === 0) && versions.length === 0;
    return {
      plan,
      removeItemIds: it.remove,
      archiveItemIds: it.archive,
      removeCategoryIds: ca.remove,
      archiveCategoryIds: ca.archive,
      removeGroupIds: gr.remove,
      archiveGroupIds: gr.archive,
      removeOptionIds: groups.filter((g) => removeGroupSet.has(g.id)).flatMap((g) => g.options.map((o) => o.id)),
      removeSlotIds: sl.remove,
      archiveSlotIds: sl.archive,
      versionIds: versions.map((v) => v.id),
    };
  }

  private async apply(tx: Tx, accountId: string, businessId: string, d: Detail, now: Date) {
    // Fiyat versiyonu taslakları ve zamanlanmışlar: bekleyen zamanlamalar iptal, versiyon silinir (kalemleri birlikte).
    if (d.versionIds.length) {
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: { in: d.versionIds } }, select: { scheduleId: true } });
      const scheduleIds = lines.map((l) => l.scheduleId).filter((x): x is string => !!x);
      if (scheduleIds.length) await tx.posMenuPriceSchedule.updateMany({ where: { id: { in: scheduleIds }, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      await tx.posPriceVersion.deleteMany({ where: { businessId, id: { in: d.versionIds } } });
    }
    // Arşive alınan ürünlerin bekleyen fiyat zamanlamaları iptal.
    if (d.archiveItemIds.length) {
      await tx.posMenuPriceSchedule.updateMany({ where: { businessId, itemId: { in: d.archiveItemIds }, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      await tx.posMenuItem.updateMany({ where: { businessId, id: { in: d.archiveItemIds } }, data: { archivedAt: now } });
    }
    if (d.archiveGroupIds.length) {
      await tx.posOptionGroup.updateMany({ where: { businessId, id: { in: d.archiveGroupIds } }, data: { archivedAt: now } });
      await tx.posOption.updateMany({ where: { groupId: { in: d.archiveGroupIds }, archivedAt: null }, data: { archivedAt: now } });
    }
    if (d.archiveSlotIds.length) await tx.posSetMenuSlot.updateMany({ where: { businessId, id: { in: d.archiveSlotIds } }, data: { archivedAt: now } });
    if (d.archiveCategoryIds.length) await tx.posMenuCategory.updateMany({ where: { businessId, id: { in: d.archiveCategoryIds } }, data: { archivedAt: now } });

    // Yabancı anahtarı olmayan ayar kayıtları: silinen ürün/seçenek/kategoriye bağlı olanlar.
    const branches = (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
    const targets = [...d.removeItemIds.map((id) => `item:${id}`), ...d.removeOptionIds.map((id) => `option:${id}`)];
    if (targets.length && branches.length) await tx.posChannelPrice.deleteMany({ where: { branchId: { in: branches }, target: { in: targets } } });
    if (targets.length) await tx.posPriceListPrice.deleteMany({ where: { list: { businessId }, target: { in: targets } } });
    if (branches.length && (d.removeItemIds.length || d.removeOptionIds.length)) {
      await removeStockOuts(tx, accountId, { branchId: { in: branches }, OR: [{ menuItemId: { in: d.removeItemIds } }, { optionId: { in: d.removeOptionIds } }] }, 'catalog');
    }
    if (d.removeItemIds.length || d.removeCategoryIds.length) {
      await tx.posStationRoute.deleteMany({ where: { businessId, OR: [{ menuItemId: { in: d.removeItemIds } }, { menuCategoryId: { in: d.removeCategoryIds } }] } });
    }
    if (d.removeItemIds.length) await tx.posSlide.updateMany({ where: { businessId, menuItemId: { in: d.removeItemIds } }, data: { menuItemId: null } });

    // Kalıcı silme (bağlı fiyat, barkod, seçim bağı, günlük sınır kayıtları yabancı anahtarla birlikte gider).
    if (d.removeItemIds.length) await tx.posMenuItem.deleteMany({ where: { businessId, id: { in: d.removeItemIds } } });
    if (d.removeGroupIds.length) await tx.posOptionGroup.deleteMany({ where: { businessId, id: { in: d.removeGroupIds } } });
    if (d.removeSlotIds.length) await tx.posSetMenuSlot.deleteMany({ where: { businessId, id: { in: d.removeSlotIds } } });
    if (d.removeCategoryIds.length) await tx.posMenuCategory.deleteMany({ where: { businessId, id: { in: d.removeCategoryIds } } });
  }
}
