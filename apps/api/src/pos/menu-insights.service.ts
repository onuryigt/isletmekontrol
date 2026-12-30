/**
 * Üstünlük turu (menü): panelde salt-okur menü görünümleri.
 *
 *  - M1  preview       Şubenin (ve kanalın) gerçek satış paketi: kasanın aldığı
 *                      paketle aynı kod yolu (şube fiyatı, kanal fiyatı, fiyat
 *                      versiyonu, tükendi, günlük sınır, set kuralları).
 *  - M7/M23 matrix     Ürün × şube: geçerli fiyat, şubeye özel mi, satışta mı,
 *                      tükendi mi; varsayılandan sapma (on binde) ve şubeler arası açıklık.
 *  - M15 reach         Yayınlanan fiyat versiyonu şube şube kasalara ulaştı mı
 *                      (kasanın son çektiği paket zamanı ≥ yayın anı).
 *  - M12 (reach içinde) versiyondaki ürünlerden etiketi eski fiyatla basılmış olanlar.
 *  - M16 optionSales   Seçenek başına dönem satış adedi ve ek ciro (ödenmiş adisyonlar).
 *  - boughtTogether    Ürünle aynı adisyonda en çok satılanlar ("yanında öner" için).
 *
 * Yetki: POS_MANAGE; şube kırılımları yalnız kapsamdaki şubeleri gösterir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { actorName } from '../stock/stock-common';
import { lockPriceBatches } from './catalog-d1b.service';
import { byItem } from './catalog-rows';
import { PosCatalogService, applyBranchPrices, effectivePrice } from './catalog.service';
import { CHANNELS } from './delivery/delivery.dto';
import { PosEventsService } from './events.service';
import type { MatrixSaveDto } from './menu-insights.controller';
import { applyDuePrices } from './price-schedule';
import { pricedItems } from './price-writer';

const PERM = 'POS_MANAGE';
const DAY_MS = 86_400_000;
/** Kasanın paketi bu kadar süredir çekilmediyse "çevrimdışı olabilir" diye ayrılır. */
export const TERMINAL_STALE_MS = 15 * 60_000;

export const TOGETHER_DAYS = 90;
/** Rastlantı sayılmasın: en az bu kadar adisyonda birlikte görülen ürün yazılır. */
export const TOGETHER_MIN = 3;
/** Çok satan üründe ürünün en yeni bu kadar adisyonuna bakılır. */
const TOGETHER_TICKETS = 5000;

/** Varsayılan fiyattan sapma, on binde (yuvarlanmış). Varsayılan 0 ise null. */
export function deviationBp(price: number, base: number): number | null {
  if (!base) return null;
  return Math.round(((price - base) / base) * 10_000);
}

/** Kasanın versiyona göre durumu. */
export function reachState(t: { catalogFetchedAt: Date | null; lastSeenAt: Date | null }, publishedAt: Date, now: Date): 'REACHED' | 'WAITING' | 'OFFLINE' {
  if (t.catalogFetchedAt && t.catalogFetchedAt.getTime() >= publishedAt.getTime()) return 'REACHED';
  const seen = Math.max(t.catalogFetchedAt?.getTime() ?? 0, t.lastSeenAt?.getTime() ?? 0);
  return now.getTime() - seen > TERMINAL_STALE_MS ? 'OFFLINE' : 'WAITING';
}

@Injectable()
export class PosMenuInsightsService {
  constructor(
    private readonly db: PrismaService,
    private readonly catalog: PosCatalogService,
    private readonly events: PosEventsService,
  ) {}

  private async branches(tx: Tx, access: Access, businessId: string) {
    const business = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const all = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, businessId: true }, orderBy: { name: 'asc' } });
    const visible = all.filter((b) => access.coversBranch(PERM, b));
    if (!visible.length) throw new ForbiddenException('Bu işletmede satış kataloğunu yönettiğiniz şube yok.');
    return { business, branches: visible };
  }

  /** M1: şubenin kasaya giden satış paketi (kanal seçilerek). */
  async preview(access: Access, branchId: string, channel = 'TAKEAWAY') {
    const ctx = await this.db.run(access, async (tx) => {
      const b = await tx.branch.findUnique({ where: { id: branchId }, include: { business: { select: { id: true, name: true, timezone: true, currency: true, archivedAt: true } } } });
      if (!b || b.archivedAt || b.business.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin satış ekranını görme yetkiniz yok.');
      return {
        accountId: access.accountId,
        businessId: b.businessId,
        branchId: b.id,
        terminalId: '',
        terminalName: 'Panel ön izlemesi',
        branchName: b.name,
        businessName: b.business.name,
        timezone: b.timezone ?? b.business.timezone,
        currency: b.business.currency,
      };
    });
    const pkg = await this.catalog.terminalPackage(ctx, CHANNELS.includes(channel) ? channel : 'TAKEAWAY', { preview: true });
    const items = pkg.body.items as { soldOut?: boolean }[];
    return { ...pkg.body, channel: CHANNELS.includes(channel) ? channel : 'TAKEAWAY', soldOutCount: items.filter((i) => i.soldOut).length };
  }

  /** M7 ve M23: ürün × şube fiyat ve satış durumu. `itemId` verilirse yalnız o ürün. */
  matrix(access: Access, businessId: string, itemId?: string, withLists = false) {
    return this.db.run(access, async (tx) => {
      const { branches } = await this.branches(tx, access, businessId);
      const ids = branches.map((b) => b.id);
      const items = await tx.posMenuItem.findMany({
        where: { businessId, archivedAt: null, ...(itemId ? { id: itemId } : {}) },
        select: { id: true, name: true, code: true, price: true, active: true, archivedAt: true, menuCategoryId: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      if (itemId && !items.length) throw new NotFoundException('Ürün bulunamadı.');
      const outs = await tx.posStockOut.findMany({ where: { branchId: { in: ids }, menuItemId: { in: items.map((i) => i.id) } }, select: { branchId: true, menuItemId: true, remaining: true, reason: true, reopenAt: true } });
      const pricesOf = byItem(await tx.posMenuItemPrice.findMany({ where: { branchId: { in: ids }, ...(itemId ? { itemId } : {}) }, select: { itemId: true, branchId: true, price: true, available: true } }));
      const outOf = new Map(outs.map((o) => [`${o.menuItemId}|${o.branchId}`, o]));
      const linked = withLists ? await this.linkedLists(tx, ids) : null;
      const rows = items.map((i) => {
        const cells = branches.map((b) => {
          const p = pricesOf(i.id).find((x) => x.branchId === b.id);
          const e = effectivePrice(i, p);
          const out = outOf.get(`${i.id}|${b.id}`);
          // Kalan adet sayacı (>0) tükendi değildir; yalnız sayaçsız işaret ya da 0.
          const soldOut = !!out && (out.remaining === null || out.remaining <= 0);
          return { branchId: b.id, price: e.price, override: p?.price != null, available: e.available, soldOut, reopenAt: soldOut ? (out!.reopenAt ?? null) : null, deviationBp: deviationBp(e.price, i.price), ...(linked ? { listPrice: linked.branchPrice(b.id, i.id) } : {}) };
        });
        const selling = cells.filter((c) => c.available);
        const prices = selling.map((c) => c.price);
        const min = prices.length ? Math.min(...prices) : null;
        const max = prices.length ? Math.max(...prices) : null;
        return {
          id: i.id,
          name: i.name,
          code: i.code,
          categoryId: i.menuCategoryId,
          active: i.active,
          price: i.price,
          cells,
          spread: min !== null && max !== null ? max - min : 0,
          spreadBp: min ? Math.round((((max ?? min) - min) / min) * 10_000) : 0,
          closedIn: cells.filter((c) => !c.available).length,
          soldOutIn: cells.filter((c) => c.soldOut).length,
          overrides: cells.filter((c) => c.override).length,
          ...(linked ? { areaPrices: linked.areaPrices(i.id) } : {}),
        };
      });
      return { branches: branches.map((b) => ({ id: b.id, name: b.name })), items: rows, ...(linked ? { areas: linked.areas, lists: linked.lists } : {}) };
    });
  }

  /** Görünen şubelere ve bölümlerine bağlı fiyat listeleri; liste fiyatı şube fiyatının önüne geçer. */
  private async linkedLists(tx: Tx, branchIds: string[]) {
    const links = await tx.posPriceListLink.findMany({ where: { branchId: { in: branchIds } }, select: { listId: true, branchId: true, areaId: true } });
    const listIds = [...new Set(links.map((l) => l.listId))];
    const listOf = new Map(links.flatMap((l) => (l.areaId ? [[l.areaId, l.listId] as const] : [])));
    const [lists, prices, areas] = await Promise.all([
      tx.posPriceList.findMany({ where: { id: { in: listIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      tx.posPriceListPrice.findMany({ where: { listId: { in: listIds }, target: { startsWith: 'item:' } }, select: { listId: true, target: true, price: true } }),
      tx.posArea.findMany({ where: { id: { in: [...listOf.keys()] }, archivedAt: null }, select: { id: true, name: true, branchId: true, revenueCenterId: true }, orderBy: { name: 'asc' } }),
    ]);
    const centers = await tx.posRevenueCenter.findMany({ where: { id: { in: areas.flatMap((a) => a.revenueCenterId ?? []) } }, select: { id: true, name: true } });
    const priceOf = new Map(prices.map((p) => [`${p.listId}|${p.target.slice(5)}`, p.price]));
    const branchList = new Map(links.flatMap((l) => (l.areaId ? [] : [[l.branchId, l.listId] as const])));
    return {
      areas: areas.map(({ revenueCenterId, ...a }) => ({ ...a, listId: listOf.get(a.id)!, revenueCenter: centers.find((c) => c.id === revenueCenterId) ?? null })),
      lists: lists.map((l) => ({ ...l, branchIds: [...branchList].flatMap(([branchId, id]) => (id === l.id ? [branchId] : [])) })),
      branchPrice: (branchId: string, itemId: string) => priceOf.get(`${branchList.get(branchId)}|${itemId}`) ?? null,
      areaPrices: (itemId: string) => areas.flatMap((a) => { const price = priceOf.get(`${listOf.get(a.id)}|${itemId}`); return price === undefined ? [] : [{ areaId: a.id, price }]; }),
    };
  }

  /** Tablodaki değişiklikler tek işlemde yazılır: biri geçmezse hiçbiri yazılmaz. Kurallar ürün kartındaki şube fiyatıyla aynıdır. */
  async saveMatrix(access: Access, dto: MatrixSaveDto) {
    const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'POS_BULK_INVALID', message });
    const { touched, ...result } = await this.db.run(access, async (tx) => {
      const { branches } = await this.branches(tx, access, dto.businessId);
      if (new Set(dto.cells.map((c) => `${c.itemId}|${c.branchId}`)).size !== dto.cells.length) throw bad(tmsg('Bir ürün aynı şubede iki kez geçiyor.'));
      if (dto.cells.some((c) => c.price === undefined && c.available === undefined)) throw bad(tmsg('Değişecek fiyat ya da satış durumu yazılmamış.'));
      if (dto.cells.some((c) => !branches.some((b) => b.id === c.branchId))) throw new ForbiddenException('Bu şubenin fiyatlarını değiştirme yetkiniz yok.');
      await lockPriceBatches(tx, dto.businessId);
      await applyDuePrices(tx, access.accountId, dto.businessId);
      const items = await pricedItems(tx, { accountId: access.accountId, businessId: dto.businessId }, dto.cells.map((c) => c.itemId));
      const rows = dto.cells.map((c) => {
        const item = items.get(c.itemId);
        if (!item || item.archivedAt) throw bad(tmsg('Listede bu işletmeye ait olmayan ürün var.'));
        const now = item.prices.find((p) => p.branchId === c.branchId);
        return { cell: c, item, price: now?.price ?? null, available: now?.available ?? true };
      });
      const stale = rows.filter((r) => r.cell.was !== undefined && r.cell.was !== r.price);
      if (stale.length) {
        throw new ConflictException({ statusCode: 409, code: 'POS_MATRIX_STALE', message: tmsg('Bazı fiyatlar siz düzenlerken değişti; tabloyu yenileyin.'), cells: stale.map((r) => ({ itemId: r.item.id, branchId: r.cell.branchId, price: r.price })) });
      }
      const changed = rows.filter((r) => (r.cell.price !== undefined && r.cell.price !== r.price) || (r.cell.available !== undefined && r.cell.available !== r.available));
      const priceReason = dto.reason || undefined;
      const saved = changed.length
        ? await applyBranchPrices(tx, access, dto.businessId, changed.map(({ cell: c, item }) => ({ item, branchId: c.branchId, dto: { ...(c.price !== undefined ? { price: c.price, priceReason } : {}), ...(c.available !== undefined ? { available: c.available } : {}) } })), await actorName(tx, access))
        : [];
      return { changed: changed.length, drafted: saved.filter((r) => 'priceDraft' in r).length, touched: [...new Set(changed.map((r) => r.cell.branchId))] };
    }, { timeoutMs: 60_000 });
    if (touched.length) this.events.publish(touched, { type: 'menu' });
    return result;
  }

  /** M15 + M12: yayınlanan versiyonun kasalara ulaşma durumu ve yeniden basılacak etiketler. */
  reach(access: Access, versionId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const v = await tx.posPriceVersion.findUnique({ where: { id: versionId }, select: { id: true, businessId: true, status: true, publishedAt: true, effectiveAt: true } });
      if (!v) throw new NotFoundException('Fiyat versiyonu bulunamadı.');
      const { branches } = await this.branches(tx, access, v.businessId);
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId }, select: { itemId: true, branchId: true, newPrice: true, channel: true } });
      // Varsayılan fiyat satırı bütün şubeleri etkiler; şube satırı yalnız o şubeyi.
      const touchesAll = lines.some((l) => !l.branchId);
      const touched = new Set(lines.map((l) => l.branchId).filter(Boolean) as string[]);
      const affected = branches.filter((b) => touchesAll || touched.has(b.id));
      const published = v.status === 'PUBLISHED' && v.publishedAt ? v.publishedAt : null;
      const terminals = await tx.posTerminal.findMany({
        where: { branchId: { in: affected.map((b) => b.id) }, revokedAt: null, pairedAt: { not: null } },
        select: { id: true, name: true, branchId: true, catalogFetchedAt: true, lastSeenAt: true },
        orderBy: { name: 'asc' },
      });
      const perBranch = affected.map((b) => {
        const list = terminals
          .filter((t) => t.branchId === b.id)
          .map((t) => ({ id: t.id, name: t.name, catalogFetchedAt: t.catalogFetchedAt, state: published ? reachState(t, published, now) : ('WAITING' as const) }));
        return { id: b.id, name: b.name, terminals: list, reached: list.filter((t) => t.state === 'REACHED').length, total: list.length };
      });
      // M12: versiyondaki ürünlerden son etiketi bugünkü fiyattan farklı basılmış olanlar (şube şube).
      const itemIds = [...new Set(lines.map((l) => l.itemId))];
      const prints = itemIds.length
        ? await tx.posLabelPrint.findMany({ where: { businessId: v.businessId, menuItemId: { in: itemIds } }, orderBy: { createdAt: 'desc' }, distinct: ['menuItemId', 'branchId'], select: { menuItemId: true, branchId: true, price: true } })
        : [];
      const current = itemIds.length
        ? await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, price: true, active: true, archivedAt: true } })
        : [];
      const currentOf = new Map(current.map((x) => [x.id, x]));
      const pricesOf = byItem(itemIds.length ? await tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds } }, select: { itemId: true, branchId: true, price: true, available: true } }) : []);
      const priceOf = (itemId: string, branchId: string | null) => {
        const i = currentOf.get(itemId);
        if (!i) return null;
        return effectivePrice(i, branchId ? pricesOf(itemId).find((p) => p.branchId === branchId) : undefined).price;
      };
      const stale = prints.filter((p) => (p.branchId === null || branches.some((b) => b.id === p.branchId)) && priceOf(p.menuItemId, p.branchId) !== null && priceOf(p.menuItemId, p.branchId) !== p.price);
      return {
        version: { id: v.id, status: v.status, publishedAt: v.publishedAt, effectiveAt: v.effectiveAt },
        published: !!published,
        reached: perBranch.reduce((n, b) => n + b.reached, 0),
        total: perBranch.reduce((n, b) => n + b.total, 0),
        branches: perBranch,
        relabel: { items: new Set(stale.map((s) => s.menuItemId)).size, branchIds: [...new Set(stale.map((s) => s.branchId))] },
      };
    });
  }

  /** M16: seçenek başına dönemdeki satış adedi ve ek ciro (ödenmiş adisyonlar, kaldırılan satır hariç). */
  optionSales(access: Access, businessId: string, days = 30, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const { branches } = await this.branches(tx, access, businessId);
      const since = new Date(now.getTime() - days * DAY_MS);
      const rows = await tx.$queryRaw<{ option_id: string; qty: Prisma.Decimal | null; revenue: bigint | null; tickets: bigint }[]>(Prisma.sql`
        SELECT l.option_id, SUM(l.quantity) AS qty, SUM(l.total) AS revenue, COUNT(DISTINCT t.id) AS tickets
        FROM pos_ticket_lines l
        JOIN pos_tickets t ON t.id = l.ticket_id
        WHERE t.business_id = ${businessId}::uuid
          AND t.branch_id = ANY(${branches.map((b) => b.id)}::uuid[])
          AND t.status = 'PAID' AND t.closed_at >= ${since}
          AND l.option_id IS NOT NULL AND l.removed_at IS NULL
        GROUP BY l.option_id`);
      return {
        days,
        since,
        branches: branches.length,
        options: rows.map((r) => ({ optionId: r.option_id, quantity: Math.round(Number(r.qty ?? 0) * 1000) / 1000, revenue: Number(r.revenue ?? 0), tickets: Number(r.tickets) })),
      };
    });
  }

  /** Ürünle aynı adisyonda satılanlar, en sıktan başlayarak. Yalnız misafire önerilebilecek ürünler. */
  boughtTogether(access: Access, itemId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const item = await tx.posMenuItem.findUnique({ where: { id: itemId }, select: { businessId: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      const { branches } = await this.branches(tx, access, item.businessId);
      const since = new Date(now.getTime() - TOGETHER_DAYS * DAY_MS);
      const rows = await tx.$queryRaw<{ item_id: string | null; tickets: bigint }[]>(Prisma.sql`
        WITH base AS MATERIALIZED (
          SELECT t.id FROM pos_tickets t
          WHERE t.business_id = ${item.businessId}::uuid AND t.branch_id = ANY(${branches.map((b) => b.id)}::uuid[])
            AND t.status = 'PAID' AND t.closed_at >= ${since}
            AND EXISTS (SELECT 1 FROM pos_ticket_lines l WHERE l.ticket_id = t.id AND l.menu_item_id = ${itemId}::uuid AND l.parent_line_id IS NULL AND l.removed_at IS NULL)
          ORDER BY t.closed_at DESC LIMIT ${TOGETHER_TICKETS}
        )
        SELECT NULL::uuid AS item_id, COUNT(*) AS tickets FROM base
        UNION ALL
        (SELECT l.menu_item_id, COUNT(DISTINCT l.ticket_id)
         FROM base JOIN pos_ticket_lines l ON l.ticket_id = base.id
         JOIN pos_menu_items i ON i.id = l.menu_item_id AND i.active AND i.archived_at IS NULL AND NOT i.open_price
         WHERE l.menu_item_id <> ${itemId}::uuid AND l.parent_line_id IS NULL AND l.removed_at IS NULL
         GROUP BY l.menu_item_id HAVING COUNT(DISTINCT l.ticket_id) >= ${TOGETHER_MIN}
         ORDER BY 2 DESC, 1 LIMIT 10)`);
      const tickets = Number(rows.find((r) => !r.item_id)?.tickets ?? 0);
      const items = rows.flatMap((r) => (r.item_id ? [{ itemId: r.item_id, tickets: Number(r.tickets), shareBp: Math.round((Number(r.tickets) / tickets) * 10_000) }] : []));
      return { days: TOGETHER_DAYS, tickets, items: items.sort((a, b) => b.tickets - a.tickets) };
    });
  }
}
