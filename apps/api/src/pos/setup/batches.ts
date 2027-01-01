/**
 * Kurulumdaki toplu eklemeler (menü yükleme, toplu masa) ve geri alınmaları.
 *
 * Kural: geri alma hiçbir şeyi silmez, arşive kaldırır; kullanılan ya da başka
 * bir ayarın gösterdiği kayıt yerinde kalır ve nedeni adıyla yazılır.
 * - Ürün: satışı, adisyon satırı, etiketi, personel puanı, reçetesi, menü
 *   ürününde ya da seçim grubunda yeri, platform eşlemesi, kampanyası, ödülü
 *   varsa kalır. Eklendikten sonra elle düzenlenen ürün de kalır; kişi isterse
 *   (`includeEdited`) o da kaldırılır.
 * - Kaldırılan ürün aynı ad ve kodla yeniden yüklenince kendi kimliğiyle ama
 *   yeni açılmış gibi gelir (`revivable`, `reviveItems`): kesintide yapılıp
 *   sonradan gelen satış ürünü bulur, eski ayar yeni yüklemeye karışmaz.
 * - Masa: adisyon açılmışsa ya da düzenlenmişse kalır.
 * Eklemeyle açılan ve boş kalan kategori silinir, bölüm arşivlenir; başka bir
 * ayarın gösterdiği kategori kalır.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { idList } from '../../db/id-list';
import { tmsg } from '../../i18n/msg';
import { actorName } from '../../stock/stock-common';
import { lockItems } from '../price-writer';
import { lockVersions } from '../price-versions.service';
import { removeStockOuts } from '../stock-out-locks';

export type BatchSource = 'AI' | 'SAMPLE' | 'EXCEL' | 'TABLES';
export type KeptReason = 'OPEN_TICKET' | 'USED' | 'RECIPE' | 'IN_SET' | 'LINKED' | 'EDITED';
export interface Entry { id: string; name: string }
export interface Kept extends Entry { reason: KeptReason }
export interface UndoPlan { remove: Entry[]; kept: Kept[]; groups: Entry[] }
type Batch = { businessId: string; itemIds: string[]; groupIds: string[]; createdAt: Date };

/** Eklemeyi geri alınabilsin diye kaydeder. Eklenen yoksa kayıt açılmaz. */
export async function recordBatch(tx: Tx, access: Access, d: { id?: string; businessId: string; branchId?: string; source: BatchSource; itemIds: string[]; groupIds: string[] }) {
  if (!d.itemIds.length && !d.groupIds.length) return null;
  const row = await tx.posSetupBatch.create({
    data: {
      ...(d.id ? { id: d.id } : {}),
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
 * Artık geçmeyen ayar (iptal lansman, eski sadakat kapsamı, kapalı ödül) sayılmaz.
 */
async function references(tx: Tx, biz: string): Promise<Refs> {
  const rows = await tx.$queryRaw<{ kind: 'items' | 'categories' | 'sources' | 'any'; id: string }[]>`
    WITH docs AS (
      SELECT (s.settings #- '{qr,products}')::text AS doc FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id WHERE b.business_id = ${biz}::uuid
      UNION ALL SELECT p.conditions::text FROM pos_promotions p WHERE p.business_id = ${biz}::uuid AND p.archived_at IS NULL
      UNION ALL SELECT concat(l.earn::text, l.reward::text) FROM loyalty_scopes l WHERE l.business_id = ${biz}::uuid
        AND NOT EXISTS (SELECT 1 FROM loyalty_scopes n WHERE n.business_id = l.business_id AND n.valid_from <= now() AND (n.valid_from, n.created_at) > (l.valid_from, l.created_at))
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
      UNION ALL SELECT 'items', g.menu_item_id FROM mobile_gift_products g WHERE g.business_id = ${biz}::uuid AND g.active
      UNION ALL SELECT 'items', l.menu_item_id FROM pos_slides l WHERE l.business_id = ${biz}::uuid AND l.archived_at IS NULL
      UNION ALL SELECT 'items', x.item_id FROM pos_external_codes x JOIN pos_menu_items i ON i.id = x.item_id WHERE i.business_id = ${biz}::uuid
      UNION ALL SELECT 'items', x.item_id FROM product_launches x JOIN pos_menu_items i ON i.id = x.item_id WHERE i.business_id = ${biz}::uuid AND x.status <> 'CANCELLED'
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
      WHERE t.business_id = ${biz}::uuid AND l.menu_item_id IS NOT NULL GROUP BY 1),
    qr AS MATERIALIZED (
      SELECT DISTINCT p->>'itemId' AS id FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id,
        jsonb_path_query(s.settings, '$.qr.products[*] ? (@.hidden == true || @.allergens != "")') p WHERE b.business_id = ${biz}::uuid AND p->>'itemId' IS NOT NULL)
    SELECT i.id, i.name, i.menu_category_id AS category, ARRAY[
      i.id IN (SELECT l.id FROM lines l WHERE l.open),
      i.id IN (SELECT l.id FROM lines l)
        OR i.product_key IN (SELECT DISTINCT si.product_key FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = ${biz}::uuid AND si.product_key IS NOT NULL)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_label_prints p WHERE p.business_id = ${biz}::uuid)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_staff_point_logs p WHERE p.business_id = ${biz}::uuid),
      i.product_key IN (SELECT r.product_key FROM stock_recipes r WHERE r.business_id = ${biz}::uuid AND r.product_key IS NOT NULL AND r.archived_at IS NULL),
      EXISTS (SELECT 1 FROM pos_set_menu_slot_items x JOIN pos_set_menu_slots s ON s.id = x.slot_id WHERE x.menu_item_id = i.id AND s.archived_at IS NULL)
        OR EXISTS (SELECT 1 FROM pos_options o JOIN pos_option_groups g ON g.id = o.group_id WHERE o.source_item_id = i.id AND o.archived_at IS NULL AND g.archived_at IS NULL),
      false,
      i.updated_at > ${b.createdAt} OR i.image_key IS NOT NULL
        OR EXISTS (SELECT 1 FROM pos_menu_item_option_groups x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_prices x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_set_menu_item_slots x WHERE x.set_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_tags x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_field_values x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_price_schedules x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_item_suggestions x WHERE x.item_id = i.id OR x.suggested_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_daily_limits x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_station_routes x WHERE x.menu_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_stock_outs x WHERE x.menu_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_channel_prices x JOIN branches b ON b.id = x.branch_id WHERE b.business_id = ${biz}::uuid AND x.target = 'item:' || i.id)
        OR EXISTS (SELECT 1 FROM pos_price_list_prices x JOIN pos_price_lists l ON l.id = x.list_id WHERE l.business_id = ${biz}::uuid AND x.target = 'item:' || i.id)
        OR i.id IN (SELECT x.item_id FROM pos_price_version_items x JOIN pos_price_versions v ON v.id = x.version_id WHERE v.business_id = ${biz}::uuid AND v.status IN ('DRAFT', 'SCHEDULED'))
        OR i.id::text IN (SELECT q.id FROM qr q)
    ] AS why
    FROM pos_menu_items i WHERE i.business_id = ${biz}::uuid AND i.archived_at IS NULL AND (i.id IN (SELECT w.id FROM ${idList(b.itemIds)})) IS TRUE
    ORDER BY i.sort_order, i.name, i.id` : [];
  const plan: UndoPlan = { remove: [], kept: [], groups: [] };
  const refs = await references(tx, biz);
  const tree = await tx.posMenuCategory.findMany({ where: { businessId: biz }, select: { id: true, name: true, parentId: true, imageKey: true, updatedAt: true } });
  for (const { id, name, category, why } of rows) {
    // Bölüm ya da seçim grubu bir kategoriden doluyorsa o kategorinin kendi ürünleri içindedir; alt kategorininkiler değil.
    const hit: Partial<Record<KeptReason, boolean>> = { IN_SET: !!category && refs.sources.has(category), LINKED: refs.items.has(id) };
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

type Revive = Pick<Prisma.PosMenuItemUncheckedCreateInput, 'name' | 'code' | 'barcode' | 'price' | 'taxRateBp' | 'saleUnit' | 'description' | 'nameI18n' | 'descriptionI18n'
  | 'menuCategoryId' | 'productCategoryId' | 'sortOrder' | 'active' | 'updatedByName'> & { id: string };

/**
 * Yeniden açılacak ürünlerin QR menüdeki eski satırlarını her şubede kaldırır:
 * yayındaki menüden, açık taslaktan ve geri dönülebilecek önceki yayınlardan.
 * Kilit sırası: fiyat sürümü, şubelerin paket ayarı (kimliğe göre), ürün.
 * Ürün satırları kilitlenmeden önce çağrılır; paket sipariş de önce şube ayarını kilitler.
 */
export async function clearQrRows(tx: Tx, businessId: string, ids: string[], branchId?: string) {
  if (!ids.length) return;
  await lockVersions(tx, businessId);
  const has = (rows: Prisma.Sql) => Prisma.sql`EXISTS (SELECT 1 FROM jsonb_path_query(${rows}, '$.products[*]') q WHERE q->>'itemId' IN (SELECT w.id::text FROM ${idList(ids)}))`;
  const without = (rows: Prisma.Sql) => Prisma.sql`CASE WHEN jsonb_typeof(${rows} -> 'products') = 'array' THEN jsonb_set(${rows}, '{products}', coalesce((
      SELECT jsonb_agg(q.row ORDER BY q.n) FROM jsonb_array_elements(${rows} -> 'products') WITH ORDINALITY q(row, n)
      WHERE q.row->>'itemId' NOT IN (SELECT w.id::text FROM ${idList(ids)})), '[]'::jsonb)) ELSE ${rows} END`;
  const live = Prisma.sql`(s.settings -> 'qr')`, content = Prisma.sql`v.content`, base = Prisma.sql`v.base`;
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT s.branch_id AS id FROM pos_delivery_settings s JOIN branches b ON b.id = s.branch_id WHERE b.business_id = ${businessId}::uuid AND ${has(live)}
    UNION SELECT v.branch_id FROM pos_qr_menu_versions v JOIN branches b ON b.id = v.branch_id
      WHERE b.business_id = ${businessId}::uuid AND v.status IN ('DRAFT', 'PUBLISHED') AND (${has(content)} OR ${has(base)})`;
  const branches = [...new Set([...found.map((r) => r.id), ...(branchId ? [branchId] : [])])].sort();
  for (const b of branches) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-delivery:' + b}, 0))`;
  if (!found.length) return;
  const at = found.map((r) => r.id);
  await tx.$executeRaw`UPDATE pos_delivery_settings s SET settings = jsonb_set(s.settings, '{qr}', ${without(live)}) WHERE s.branch_id = ANY(${at}::uuid[]) AND ${has(live)}`;
  // Açık taslağı düzenleyen ekran eski satırı geri yazmasın diye sürümü ilerler.
  await tx.$executeRaw`UPDATE pos_qr_menu_versions v SET content = ${without(content)}, base = ${without(base)}, revision = v.revision + 1
    WHERE v.branch_id = ANY(${at}::uuid[]) AND v.status IN ('DRAFT', 'PUBLISHED') AND (${has(content)} OR ${has(base)})`;
}

/**
 * Arşivdeki ürünü yeni yüklemenin bilgisiyle geri açar. Yalnız kimliği ve
 * geçmişi (satış, denetim) eskidir; ayarları yeni açılan ürünle aynıdır.
 * Üründe yeni bir ayar açılırsa burada da sıfırlanmalı (testi bunu denetler).
 */
export async function reviveItems(tx: Tx, access: Access, businessId: string, items: Revive[]) {
  const ids = items.map((i) => i.id);
  if (!ids.length) return;
  await clearQrRows(tx, businessId, ids);
  await lockItems(tx, access.accountId, ids);
  // Kilit beklerken biri ürünü arşivden almış ya da başka bir yükleme açmış olabilir; onun yazdığı ezilmez.
  const still = new Set((await revivable(tx, businessId)).values());
  if (ids.some((id) => !still.has(id))) throw new ConflictException({ statusCode: 409, code: 'POS_CATALOG_CHANGED', message: tmsg('Katalog bu sırada başka bir ekranda değişti. Hiçbir ürün eklenmedi; yeniden deneyin.') });
  const itemId = { in: ids }, { accountId } = access;
  await tx.posMenuItemPrice.deleteMany({ where: { itemId } });
  await tx.posMenuPriceSchedule.deleteMany({ where: { itemId, appliedAt: null } });
  const open = await tx.posPriceVersion.findMany({ where: { businessId, status: { in: ['DRAFT', 'SCHEDULED'] } }, select: { id: true } });
  if (open.length) await tx.posPriceVersionItem.deleteMany({ where: { itemId, versionId: { in: open.map((v) => v.id) } } });
  await tx.posMenuItemBarcode.deleteMany({ where: { itemId } });
  await tx.posMenuItemOptionGroup.deleteMany({ where: { itemId } });
  await tx.posMenuItemTag.deleteMany({ where: { itemId } });
  await tx.posItemSuggestion.deleteMany({ where: { OR: [{ itemId }, { suggestedItemId: itemId }] } });
  await tx.posDailyLimit.deleteMany({ where: { itemId } });
  await tx.posStationRoute.deleteMany({ where: { menuItemId: itemId } });
  await removeStockOuts(tx, accountId, { menuItemId: itemId }, 'catalog');
  await tx.posChannelPrice.deleteMany({ where: { accountId, target: { in: ids.map((id) => `item:${id}`) } } });
  await tx.posPriceListPrice.deleteMany({ where: { accountId, target: { in: ids.map((id) => `item:${id}`) } } });
  const json = (v: unknown) => (v === Prisma.DbNull ? null : (v ?? null));
  const rows = items.map((i) => ({ id: i.id, name: i.name, code: i.code, barcode: i.barcode, price: i.price, tax: i.taxRateBp ?? 1000, unit: i.saleUnit ?? 'PIECE', description: i.description,
    name_i18n: json(i.nameI18n), description_i18n: json(i.descriptionI18n), category: i.menuCategoryId, report: i.productCategoryId, sort: i.sortOrder ?? 0, active: i.active ?? true, by: i.updatedByName }));
  await tx.$executeRaw`
    UPDATE pos_menu_items i SET archived_at = NULL, updated_at = ${new Date()}::timestamp, updated_by_name = v.by, name = v.name, code = v.code, barcode = v.barcode, price = v.price,
      fiscal_tax_group_id = NULL, tax_rate_bp = v.tax, sale_unit = v.unit, description = v.description, name_i18n = nullif(v.name_i18n, 'null'::jsonb), description_i18n = nullif(v.description_i18n, 'null'::jsonb),
      menu_category_id = v.category, product_category_id = v.report, sort_order = v.sort, active = v.active, kind = 'ITEM', open_price = false, print_label = NULL, color = NULL, image_key = NULL,
      kiosk_image_key = NULL, split_options_per_unit = false, print_as_single_line = false, staff_allowed = false, staff_points = NULL, course_no = NULL, favorite = false, allergens = '{}', calories = NULL, prep_minutes = NULL
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(id uuid, name text, code text, barcode text, price int, tax int, unit text, description text, name_i18n jsonb, description_i18n jsonb,
      category uuid, report uuid, sort int, active boolean, by text)
    WHERE i.id = v.id AND i.account_id = ${accountId}::uuid AND i.business_id = ${businessId}::uuid`;
}
