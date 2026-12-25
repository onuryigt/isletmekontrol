/**
 * Kurulumdaki toplu eklemeler (menü yükleme, toplu masa) ve geri alınmaları.
 *
 * Kural: geri alma yalnız kullanılmayanı kaldırır; kullanılan yerinde kalır ve
 * nedeni adıyla yazılır.
 * - Ürün: satışı, adisyon satırı, etiketi, personel puanı, reçetesi ya da menü
 *   ürünündeki yeri varsa kalır. Eklendikten sonra elle düzenlenen ürün de
 *   kalır; kişi isterse (`includeEdited`) o da kaldırılır. Kaldırılan ürün
 *   silinir ki aynı menü yeniden yüklenebilsin.
 * - Masa: adisyon açılmışsa kalır; öteki arşivlenir.
 * Eklemeyle açılan kategori ya da bölüm, içinde bir şey kalmadıysa kaldırılır.
 */
import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { idList } from '../../db/id-list';
import { actorName } from '../../stock/stock-common';

export type BatchSource = 'AI' | 'SAMPLE' | 'EXCEL' | 'TABLES';
export type KeptReason = 'OPEN_TICKET' | 'USED' | 'RECIPE' | 'IN_SET' | 'EDITED';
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

const REASONS: KeptReason[] = ['OPEN_TICKET', 'USED', 'RECIPE', 'IN_SET', 'EDITED'];

export async function menuPlan(tx: Tx, b: Batch, includeEdited: boolean): Promise<UndoPlan> {
  // Ürünün neden kalacağı; dizi sırası REASONS ile aynıdır. Satışlar işletme için bir kez okunur, ürün başına taranmaz.
  const biz = b.businessId;
  const rows = b.itemIds.length ? await tx.$queryRaw<{ id: string; name: string; why: boolean[] }[]>`
    WITH lines AS MATERIALIZED (
      SELECT l.menu_item_id AS id, bool_or(t.status = 'OPEN' AND l.removed_at IS NULL) AS open
      FROM pos_ticket_lines l JOIN pos_tickets t ON t.id = l.ticket_id
      WHERE t.business_id = ${biz}::uuid AND l.menu_item_id IS NOT NULL GROUP BY 1)
    SELECT i.id, i.name, ARRAY[
      i.id IN (SELECT l.id FROM lines l WHERE l.open),
      i.id IN (SELECT l.id FROM lines l)
        OR i.product_key IN (SELECT DISTINCT si.product_key FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = ${biz}::uuid AND si.product_key IS NOT NULL)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_label_prints p WHERE p.business_id = ${biz}::uuid)
        OR i.id IN (SELECT DISTINCT p.menu_item_id FROM pos_staff_point_logs p WHERE p.business_id = ${biz}::uuid),
      i.product_key IN (SELECT r.product_key FROM stock_recipes r WHERE r.business_id = ${biz}::uuid AND r.product_key IS NOT NULL AND r.archived_at IS NULL),
      EXISTS (SELECT 1 FROM pos_set_menu_slot_items x WHERE x.menu_item_id = i.id),
      i.updated_at > ${b.createdAt} OR i.image_key IS NOT NULL
        OR EXISTS (SELECT 1 FROM pos_menu_item_option_groups x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_prices x WHERE x.item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_set_menu_item_slots x WHERE x.set_item_id = i.id)
        OR EXISTS (SELECT 1 FROM pos_menu_item_tags x WHERE x.item_id = i.id)
    ] AS why
    FROM pos_menu_items i WHERE i.business_id = ${biz}::uuid AND i.archived_at IS NULL AND (i.id IN (SELECT w.id FROM ${idList(b.itemIds)})) IS TRUE
    ORDER BY i.sort_order, i.name, i.id` : [];
  const plan: UndoPlan = { remove: [], kept: [], groups: [] };
  for (const { id, name, why } of rows) {
    const reason = REASONS.find((r, n) => why[n] && !(r === 'EDITED' && includeEdited));
    if (reason) plan.kept.push({ id, name, reason });
    else plan.remove.push({ id, name });
  }
  if (b.groupIds.length) {
    // Boş kalan kategori alttan üste kaldırılır; başkasının koyduğu ürün ya da alt kategori varsa kalır.
    const gone = new Set(plan.remove.map((r) => r.id));
    const cats = await tx.posMenuCategory.findMany({ where: { businessId: b.businessId, OR: [{ id: { in: b.groupIds } }, { parentId: { in: b.groupIds } }] }, select: { id: true, name: true, parentId: true } });
    const items = await tx.posMenuItem.findMany({ where: { businessId: b.businessId, menuCategoryId: { in: b.groupIds } }, select: { id: true, menuCategoryId: true } });
    const own = new Set(b.groupIds);
    const busy = new Set(items.filter((i) => !gone.has(i.id)).map((i) => i.menuCategoryId!));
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

export async function tablesPlan(tx: Tx, b: Batch): Promise<UndoPlan> {
  const rows = b.itemIds.length ? await tx.$queryRaw<{ id: string; name: string; area: string; open: boolean; used: boolean }[]>`
    SELECT t.id, t.name, t.area_id AS area,
      EXISTS (SELECT 1 FROM pos_tickets x WHERE x.table_id = t.id AND x.status = 'OPEN') AS open,
      EXISTS (SELECT 1 FROM pos_tickets x WHERE x.table_id = t.id) AS used
    FROM pos_tables t WHERE t.archived_at IS NULL AND (t.id IN (SELECT w.id FROM ${idList(b.itemIds)})) IS TRUE
    ORDER BY t.sort_order, t.name, t.id` : [];
  const plan: UndoPlan = { remove: [], kept: [], groups: [] };
  for (const { id, name, open, used } of rows) {
    if (open || used) plan.kept.push({ id, name, reason: open ? 'OPEN_TICKET' : 'USED' });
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
