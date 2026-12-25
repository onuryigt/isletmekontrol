/**
 * Kurulumdaki toplu eklemeler (menü yükleme, toplu masa) ve geri alınmaları.
 *
 * Kural: geri alma hiçbir şeyi silmez, arşive kaldırır; kullanılan ya da başka
 * bir ayarın gösterdiği kayıt yerinde kalır ve nedeni adıyla yazılır.
 * - Ürün: satışı, adisyon satırı, etiketi, personel puanı, reçetesi, menü
 *   ürününde ya da seçim grubunda yeri, platform eşlemesi, kampanyası, ödülü
 *   varsa kalır. Eklendikten sonra elle düzenlenen ürün de kalır; kişi isterse
 *   (`includeEdited`) o da kaldırılır.
 * - Kaldırılan ürün aynı ad ve kodla yeniden yüklenince kendi kimliğiyle geri
 *   gelir (`revivable`): kesintide yapılıp sonradan gelen satış ürünü bulur.
 * - Masa: adisyon açılmışsa ya da düzenlenmişse kalır.
 * Eklemeyle açılan ve boş kalan kategori silinir, bölüm arşivlenir; başka bir
 * ayarın gösterdiği kategori kalır.
 */
import type { Prisma } from '@prisma/client';

import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { idList } from '../../db/id-list';
import { actorName } from '../../stock/stock-common';
import { lockItems } from '../price-writer';

export type BatchSource = 'AI' | 'SAMPLE' | 'EXCEL' | 'TABLES';
export type KeptReason = 'OPEN_TICKET' | 'USED' | 'RECIPE' | 'IN_SET' | 'LINKED' | 'EDITED';
export interface Entry { id: string; name: string }
export interface Kept extends Entry { reason: KeptReason }
export interface UndoPlan { remove: Entry[]; kept: Kept[]; groups: Entry[] }
type Batch = { businessId: string; itemIds: string[]; groupIds: string[]; createdAt: Date };

/** Eklemeyi geri alınabilsin diye kaydeder. Eklenen yoksa kayıt açılmaz. */
export async function recordBatch(tx: Tx, access: Access, d: { businessId: string; branchId?: string; source: BatchSource; itemIds: string[]; groupIds: string[] }) {
  if (!d.itemIds.length && !d.groupIds.length) return null;
  const row = await tx.posSetupBatch.create({
    data: {
      accountId: access.accountId, businessId: d.businessId, branchId: d.branchId ?? null, kind: d.source === 'TABLES' ? 'TABLES' : 'MENU', source: d.source,
      itemIds: d.itemIds, groupIds: d.groupIds, createdByName: await actorName(tx, access), createdAt: new Date(),
    },
  });
  return row.id;
}

const REASONS: KeptReason[] = ['OPEN_TICKET', 'USED', 'RECIPE', 'IN_SET', 'LINKED', 'EDITED'];

type Refs = { items: Set<string>; categories: Set<string>; sources: Set<string> };

/**
 * Ürün ve kategoriyi kimliğiyle gösteren ayarlar. Yabancı anahtarı olmayanlar
 * (kampanya, platform eşlemesi, sadakat kapsamı…) kimlik yok olunca sessizce
 * boşa düşer; bu yüzden gösterilen kayıt kaldırılmaz. JSON ayarların şekli
 * değişse de atlanmasın diye içlerindeki bütün kimlikler toplanır. QR ürün
 * listesi sayılmaz: yükleme oraya her ürünün açıklamasını kendisi yazar.
 */
async function references(tx: Tx, biz: string): Promise<Refs> {
  const rows = await tx.$queryRaw<{ kind: 'items' | 'categories' | 'sources' | 'any'; id: string }[]>`
    WITH docs AS (
      SELECT (s.settings #- '{qr,products}')::text AS doc FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id WHERE b.business_id = ${biz}::uuid
      UNION ALL SELECT p.conditions::text FROM pos_promotions p WHERE p.business_id = ${biz}::uuid AND p.archived_at IS NULL
      UNION ALL SELECT concat(l.earn::text, l.reward::text) FROM loyalty_scopes l WHERE l.business_id = ${biz}::uuid
      UNION ALL SELECT l.loyalty_rules::text FROM pos_ops_policies l WHERE l.business_id = ${biz}::uuid
    )
    SELECT DISTINCT kind, id::text FROM (
      SELECT 'any' AS kind, m[1]::uuid AS id FROM docs, regexp_matches(doc, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') m
      UNION ALL SELECT 'items', unnest(p.item_ids || p.trigger_item_ids) FROM pos_promotions p WHERE p.business_id = ${biz}::uuid AND p.archived_at IS NULL
      UNION ALL SELECT 'categories', unnest(p.category_ids || p.trigger_category_ids) FROM pos_promotions p WHERE p.business_id = ${biz}::uuid AND p.archived_at IS NULL
      UNION ALL SELECT 'items', unnest(n.item_ids) FROM pos_note_presets n WHERE n.business_id = ${biz}::uuid AND n.archived_at IS NULL
      UNION ALL SELECT 'categories', unnest(n.category_ids) FROM pos_note_presets n WHERE n.business_id = ${biz}::uuid AND n.archived_at IS NULL
      UNION ALL SELECT 'items', unnest(v.item_ids) FROM pos_qr_menu_views v JOIN branches b ON b.id = v.branch_id WHERE b.business_id = ${biz}::uuid AND v.archived_at IS NULL
      UNION ALL SELECT 'categories', unnest(v.category_ids) FROM pos_qr_menu_views v JOIN branches b ON b.id = v.branch_id WHERE b.business_id = ${biz}::uuid AND v.archived_at IS NULL
      UNION ALL SELECT 'items', g.menu_item_id FROM mobile_gift_products g WHERE g.business_id = ${biz}::uuid
      UNION ALL SELECT 'items', l.menu_item_id FROM pos_slides l WHERE l.business_id = ${biz}::uuid AND l.archived_at IS NULL
      UNION ALL SELECT 'items', x.item_id FROM pos_external_codes x JOIN pos_menu_items i ON i.id = x.item_id WHERE i.business_id = ${biz}::uuid
      UNION ALL SELECT 'items', x.item_id FROM product_launches x JOIN pos_menu_items i ON i.id = x.item_id WHERE i.business_id = ${biz}::uuid
      UNION ALL SELECT 'items', x.drink_item_id FROM pos_staff_points x JOIN pos_menu_items i ON i.id = x.drink_item_id WHERE i.business_id = ${biz}::uuid
      UNION ALL SELECT 'categories', r.menu_category_id FROM pos_station_routes r WHERE r.business_id = ${biz}::uuid
      UNION ALL SELECT 'categories', p.menu_category_id FROM pos_item_proposals p WHERE p.business_id = ${biz}::uuid AND p.status = 'PENDING'
      UNION ALL SELECT 'sources', g.source_category_id FROM pos_option_groups g WHERE g.business_id = ${biz}::uuid AND g.archived_at IS NULL
      UNION ALL SELECT 'sources', g.source_category_id FROM pos_set_menu_slots g WHERE g.business_id = ${biz}::uuid AND g.archived_at IS NULL
    ) x WHERE id IS NOT NULL`;
  const of = (...kinds: string[]) => new Set(rows.filter((r) => kinds.includes(r.kind)).map((r) => r.id));
  return { items: of('items', 'any'), categories: of('categories', 'sources', 'any'), sources: of('sources') };
}

export async function menuPlan(tx: Tx, b: Batch, includeEdited: boolean): Promise<UndoPlan> {
  // Ürünün neden kalacağı; dizi sırası REASONS ile aynıdır. Satışlar işletme için bir kez okunur, ürün başına taranmaz.
  const biz = b.businessId;
  const rows = b.itemIds.length ? await tx.$queryRaw<{ id: string; name: string; category: string | null; why: boolean[] }[]>`
    WITH lines AS MATERIALIZED (
      SELECT l.menu_item_id AS id, bool_or(t.status = 'OPEN' AND l.removed_at IS NULL) AS open
      FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id
      WHERE t.business_id = ${biz}::uuid AND l.menu_item_id IS NOT NULL GROUP BY 1)
    SELECT i.id, i.name, i.menu_category_id AS category, ARRAY[
      i.id IN (SELECT l.id FROM lines l WHERE l.open),
      i.id IN (SELECT l.id FROM lines l)
        OR i.product_key IN (SELECT DISTINCT si.product_key FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = ${biz}::uuid AND si.product_key IS NOT NULL)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_label_prints p WHERE p.business_id = ${biz}::uuid)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_staff_point_logs p WHERE p.business_id = ${biz}::uuid),
      i.product_key IN (SELECT r.product_key FROM stock_recipes r WHERE r.business_id = ${biz}::uuid AND r.product_key IS NOT NULL AND r.archived_at IS NULL),
      EXISTS (SELECT 1 FROM pos_set_menu_slot_items x WHERE x.menu_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_options o WHERE o.source_item_id = i.id AND o.archived_at IS NULL),
      false,
      i.updated_at > ${b.createdAt} OR i.image_key IS NOT NULL
        OR EXISTS (SELECT 1 FROM pos_menu_item_option_groups x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_prices x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_set_menu_item_slots x WHERE x.set_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_tags x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_price_schedules x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_item_suggestions x WHERE x.item_id = i.id OR x.suggested_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_daily_limits x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_station_routes x WHERE x.menu_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_stock_outs x WHERE x.menu_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_channel_prices x JOIN branches b ON b.id = x.branch_id WHERE b.business_id = ${biz}::uuid AND x.target = 'item:' || i.id)
        OR EXISTS (SELECT 1 FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id,
          jsonb_path_query(s.settings, '$.qr.products[*] ? (@.hidden == true || @.allergens != "")') q WHERE b.business_id = ${biz}::uuid AND q->>'itemId' = i.id::text)
    ] AS why
    FROM pos_menu_items i WHERE i.business_id = ${biz}::uuid AND i.archived_at IS NULL AND (i.id IN (SELECT w.id FROM ${idList(b.itemIds)})) IS TRUE
    ORDER BY i.sort_order, i.name, i.id` : [];
  const plan: UndoPlan = { remove: [], kept: [], groups: [] };
  const refs = await references(tx, biz);
  const tree = await tx.posMenuCategory.findMany({ where: { businessId: biz }, select: { id: true, name: true, parentId: true, imageKey: true, updatedAt: true } });
  const parentOf = new Map(tree.map((c) => [c.id, c.parentId]));
  // Bölüm ya da seçim grubu bu kategoriden doluyorsa kategorideki her ürün onun içindedir.
  const feeds = (category: string | null) => {
    for (let c = category, n = 0; c && n < 10; c = parentOf.get(c) ?? null, n++) if (refs.sources.has(c)) return true;
    return false;
  };
  for (const { id, name, category, why } of rows) {
    const hit: Partial<Record<KeptReason, boolean>> = { IN_SET: feeds(category), LINKED: refs.items.has(id) };
    const reason = REASONS.find((r, n) => (why[n] || hit[r]) && !(r === 'EDITED' && includeEdited));
    if (reason) plan.kept.push({ id, name, reason });
    else plan.remove.push({ id, name });
  }
  if (b.groupIds.length) {
    // Boş kalan kategori alttan üste kaldırılır; başkasının koyduğu ürün ya da alt kategori varsa kalır.
    const gone = new Set(plan.remove.map((r) => r.id));
    const cats = tree;
    const items = await tx.posMenuItem.findMany({ where: { businessId: b.businessId, menuCategoryId: { in: b.groupIds }, OR: [{ archivedAt: null }, { id: { notIn: b.itemIds } }] }, select: { id: true, menuCategoryId: true } });
    const own = new Set(b.groupIds);
    const busy = new Set(items.filter((i) => !gone.has(i.id)).map((i) => i.menuCategoryId!));
    for (const c of cats) if (refs.categories.has(c.id) || (!includeEdited && (c.imageKey || c.updatedAt > b.createdAt))) busy.add(c.id);
    const drop = new Set<string>();
    for (let found = true; found;) {
      found = false;
      for (const c of cats) {
        if (drop.has(c.id) || !own.has(c.id) || busy.has(c.id) || cats.some((x) => x.parentId === c.id && !drop.has(x.id))) continue;
        drop.add(c.id);
        plan.groups.push({ id: c.id, name: c.name });
        found = true;
      }
    }
  }
  return plan;
}

export async function tablesPlan(tx: Tx, b: Batch, includeEdited: boolean): Promise<UndoPlan> {
  const rows = b.itemIds.length ? await tx.$queryRaw<{ id: string; name: string; open: boolean; used: boolean; edited: boolean }[]>`
    SELECT t.id, t.name, t.updated_at > ${b.createdAt} AS edited,
      EXISTS (SELECT 1 FROM pos_tickets x WHERE x.table_id = t.id AND x.status = 'OPEN') AS open,
      EXISTS (SELECT 1 FROM pos_tickets x WHERE x.table_id = t.id) AS used
    FROM pos_tables t WHERE t.archived_at IS NULL AND (t.id IN (SELECT w.id FROM ${idList(b.itemIds)})) IS TRUE
    ORDER BY t.sort_order, t.name, t.id` : [];
  const plan: UndoPlan = { remove: [], kept: [], groups: [] };
  for (const { id, name, open, used, edited } of rows) {
    if (open || used || (edited && !includeEdited)) plan.kept.push({ id, name, reason: open ? 'OPEN_TICKET' : used ? 'USED' : 'EDITED' });
    else plan.remove.push({ id, name });
  }
  if (b.groupIds.length) {
    const areas = await tx.posArea.findMany({ where: { id: { in: b.groupIds }, archivedAt: null }, select: { id: true, name: true, fixtures: true, tables: { where: { archivedAt: null }, select: { id: true } } }, orderBy: { sortOrder: 'asc' } });
    const gone = new Set(plan.remove.map((r) => r.id));
    for (const a of areas) {
      if (a.tables.every((t) => gone.has(t.id)) && !(Array.isArray(a.fixtures) && a.fixtures.length)) plan.groups.push({ id: a.id, name: a.name });
    }
  }
  return plan;
}

/** Geri almanın arşive kaldırdığı ürünler: ürün anahtarı → kimlik. Kişinin kendi arşivlediği ürün sayılmaz. */
export async function revivable(tx: Tx, businessId: string) {
  const rows = await tx.$queryRaw<{ id: string; key: string }[]>`
    SELECT i.id, i.product_key AS key FROM pos_setup_batches b CROSS JOIN LATERAL unnest(b.item_ids) w(id) JOIN pos_menu_items i ON i.id = w.id
    WHERE b.business_id = ${businessId}::uuid AND b.kind = 'MENU' AND i.business_id = ${businessId}::uuid AND i.kind = 'ITEM' AND i.archived_at = b.undone_at`;
  return new Map(rows.map((r) => [r.key, r.id]));
}

/** Arşivdeki ürünü yeni yüklemenin bilgisiyle geri açar. Eski yüklemeden kalan fiyat, barkod ve tükendi kaydı yeni bilgiyi ezmesin. */
export async function reviveItems(tx: Tx, access: Access, items: (Prisma.PosMenuItemUncheckedUpdateInput & { id: string })[]) {
  const ids = items.map((i) => i.id);
  if (!ids.length) return;
  await lockItems(tx, access.accountId, ids);
  const itemId = { in: ids };
  await tx.posMenuItemPrice.deleteMany({ where: { itemId } });
  await tx.posMenuPriceSchedule.deleteMany({ where: { itemId, appliedAt: null } });
  await tx.posMenuItemBarcode.deleteMany({ where: { itemId } });
  await tx.posStockOut.deleteMany({ where: { menuItemId: itemId } });
  await tx.posChannelPrice.deleteMany({ where: { accountId: access.accountId, target: { in: ids.map((id) => `item:${id}`) } } });
  for (const { id, ...data } of items) await tx.posMenuItem.update({ where: { id }, data: { active: true, openPrice: false, ...data, archivedAt: null } });
}
