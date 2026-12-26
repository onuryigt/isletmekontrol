/**
 * POS-2: seçenek ve set menü raporları (Kardo'daki dört raporun karşılığı ve
 * fazlası). Satış ekranının adisyon satırlarından okunur: seçim grubu,
 * seçenek, porsiyon ve menü bölümü bilgisi yalnız orada vardır. Kapsam ve
 * iş günü satış kaydından (`sales`) gelir; yalnız tamamlanmış fişler sayılır.
 *
 *  - option-sales     Seçim grubu satışları: grup › seçenek; adet, ek ciro, grup içi pay.
 *  - product-options  Ürün opsiyonları: ürün › grup › seçenek; seçilme oranı.
 *  - set-components   Menü bileşenleri: menü › bölüm › bileşen; adet, pay, fark cirosu.
 *  - option-groups    Seçim grupları: tanım (tür, tekli/çoklu, en az/en çok, ürün
 *                     sayısı) ve dönemdeki seçim adedi ile ek ciro.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import type { Card, Col, ColKind, ReportResult, Row } from './sales-depth.service';
import { trMatch } from '../db/tr-search';

const sql = Prisma.sql;
type Sql = Prisma.Sql;

export interface OptionReportCtx {
  tx: Tx;
  /** Satış kaydı süzgeci (kapsam, iş günü, tamamlandı). `s` takma adıyla. */
  where: Sql;
  businessIds: string[];
  groupBy?: string;
  q?: string;
  /** d1c: seçim grubu çoklu süzgeci (grup kimlikleri). */
  groupIds?: string[];
  reportGroupId?: string;
  activeOnly?: boolean;
  limit: number;
  /** Seçim grupları raporunda dönem kullanımı (seçim adedi, ek ciro) eklensin; yoksa tarihsiz yapı raporu. */
  usage?: boolean;
  /** Seçim grubu satışlarında şube sütunları; verilmezse yazılmaz. */
  branches?: { id: string; name: string; archived: boolean }[];
}

/** Kardo ile aynı: seçenek raporlarında en uzun aralık 730 gün (B·R267–R269). */
export const OPTION_REPORT_MAX_DAYS = 730;

/** Seçim grubu çoklu süzgeci (`col` grup kimliği sütunu). */
function groupFilter(ctx: OptionReportCtx, col: Sql): Sql {
  const selected = ctx.groupIds?.length ? sql`${col} = ANY(${ctx.groupIds}::uuid[])` : sql`TRUE`;
  return ctx.activeOnly ? sql`${selected} AND g.archived_at IS NULL` : selected;
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const qty = (v: unknown) => Math.round(num(v) * 1000) / 1000;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const c = (key: string, label: string, kind: ColKind = 'text'): Col => ({ key, label, kind });

/** Tamamlanmış satışların POS adisyon satırları. */
const LINES = sql`FROM sales s
  JOIN branches br ON br.id = s.branch_id
  JOIN businesses b ON b.id = s.business_id
  JOIN pos_tickets t ON t.sale_id = s.id
  JOIN pos_ticket_lines l ON l.ticket_id = t.id AND l.removed_at IS NULL`;

/** Seçim grubunun türü: porsiyon, zorunlu ya da isteğe bağlı. */
const GROUP_TYPE = sql`CASE WHEN g.kind = 'PORTION' OR l.kind = 'PORTION' THEN 'portion' WHEN COALESCE(g.min_select, 0) > 0 THEN 'required' ELSE 'optional' END`;
const TYPE_LABEL: Record<string, string> = { portion: 'Porsiyon', required: 'Zorunlu', optional: 'İsteğe bağlı' };

function tab(groupBy: string | undefined): Sql {
  if (groupBy === 'required' || groupBy === 'optional' || groupBy === 'portion') return sql`${GROUP_TYPE} = ${groupBy}`;
  return sql`TRUE`;
}

/** Seçimin ek cirosu: seçenekte kendi tutarı, porsiyonda farkı × adet (ürün fiyatına katılmış). */
const EXTRA = sql`(CASE WHEN l.kind = 'PORTION' THEN ROUND(l.price_delta * l.quantity) ELSE l.total END)`;

/** "Dönemde hiç seçilmeyen" listesinde en çok bu kadar satır gösterilir (kart sayısı tamamını sayar). */
export const IDLE_ROWS = 200;

/** Tanımdaki seçim grubu türü (satır yokken): porsiyon, zorunlu ya da isteğe bağlı. */
const DEF_TYPE = sql`CASE WHEN g.kind = 'PORTION' THEN 'portion' WHEN COALESCE(g.min_select, 0) > 0 THEN 'required' ELSE 'optional' END`;
function defTab(groupBy: string | undefined): Sql {
  if (groupBy === 'required' || groupBy === 'optional' || groupBy === 'portion') return sql`${DEF_TYPE} = ${groupBy}`;
  return sql`TRUE`;
}

/**
 * u-rapor-satis (33): satışta etkin ürüne bağlı olduğu hâlde dönemde hiç
 * seçilmeyen seçenekler (arşivlenmemiş, açık; ürün kartında gizlenmemiş).
 */
async function idleOptions(ctx: OptionReportCtx): Promise<{ count: number; rows: Row[] }> {
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`o.name`, ctx.q)} OR ${trMatch(sql`g.name`, ctx.q)})` : sql`TRUE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT g.name AS grp, o.name AS option, ${DEF_TYPE} AS type,
      (SELECT COUNT(*) FROM pos_menu_item_option_groups x JOIN pos_menu_items mi ON mi.id = x.item_id AND mi.archived_at IS NULL
        WHERE x.group_id = g.id AND NOT (o.id = ANY(x.hidden_option_ids)))::int AS products,
      COUNT(*) OVER ()::int AS n
    FROM pos_options o JOIN pos_option_groups g ON g.id = o.group_id
    WHERE g.business_id = ANY(${ctx.businessIds}::uuid[]) AND g.archived_at IS NULL AND o.archived_at IS NULL AND o.active
      AND ${defTab(ctx.groupBy)} AND ${groupFilter(ctx, sql`g.id`)} AND ${search}
      AND EXISTS (SELECT 1 FROM pos_menu_item_option_groups x JOIN pos_menu_items mi ON mi.id = x.item_id AND mi.archived_at IS NULL
        WHERE x.group_id = g.id AND NOT (o.id = ANY(x.hidden_option_ids)))
      AND NOT EXISTS (SELECT 1 ${LINES} WHERE ${ctx.where} AND l.option_id = o.id)
    ORDER BY g.sort_order, g.name, o.sort_order, o.name LIMIT ${IDLE_ROWS}`);
  return { count: num(raw[0]?.n), rows: raw.map((r) => ({ group: r.grp, option: r.option, type: TYPE_LABEL[String(r.type)] ?? r.type, products: num(r.products) })) };
}

/**
 * u-rapor-satis (34): dönemde satılan ürünün kartındaki, o üründe hiç
 * seçilmeyen seçenekler (ürün × seçenek).
 */
async function idleProductOptions(ctx: OptionReportCtx): Promise<{ count: number; rows: Row[] }> {
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`mi.name`, ctx.q)} OR ${trMatch(sql`o.name`, ctx.q)})` : sql`TRUE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT mi.name AS product, g.name AS grp, o.name AS option, ${DEF_TYPE} AS type, COUNT(*) OVER ()::int AS n
    FROM pos_menu_item_option_groups x
    JOIN pos_menu_items mi ON mi.id = x.item_id AND mi.archived_at IS NULL
    JOIN pos_option_groups g ON g.id = x.group_id AND g.archived_at IS NULL
    JOIN pos_options o ON o.group_id = g.id AND o.archived_at IS NULL AND o.active AND NOT (o.id = ANY(x.hidden_option_ids))
    WHERE g.business_id = ANY(${ctx.businessIds}::uuid[]) AND ${defTab(ctx.groupBy)} AND ${groupFilter(ctx, sql`g.id`)} AND ${search}
      ${ctx.reportGroupId ? sql`AND EXISTS (SELECT 1 FROM product_report_group_items gi WHERE gi.account_id = mi.account_id AND gi.group_id = ${ctx.reportGroupId}::uuid AND gi.product_key = mi.product_key)` : sql``}
      AND EXISTS (SELECT 1 ${LINES} WHERE ${ctx.where} AND l.menu_item_id = mi.id AND l.kind IN ('ITEM', 'COMPONENT'))
      AND NOT EXISTS (SELECT 1 ${LINES} JOIN pos_ticket_lines p ON p.id = l.parent_line_id WHERE ${ctx.where} AND l.option_id = o.id AND p.menu_item_id = mi.id)
    ORDER BY mi.name, g.sort_order, g.name, o.sort_order, o.name LIMIT ${IDLE_ROWS}`);
  return { count: num(raw[0]?.n), rows: raw.map((r) => ({ product: r.product, group: r.grp, option: r.option, type: TYPE_LABEL[String(r.type)] ?? r.type })) };
}

/**
 * u-rapor-satis (35): dönemde satılan set menünün bölümünde seçilebildiği
 * hâlde hiç seçilmeyen bileşenler.
 */
async function idleComponents(ctx: OptionReportCtx): Promise<{ count: number; rows: Row[] }> {
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`sm.name`, ctx.q)} OR ${trMatch(sql`ci.name`, ctx.q)} OR ${trMatch(sql`slot.name`, ctx.q)})` : sql`TRUE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT sm.name AS menu, slot.name AS slot, ci.name AS component, COUNT(*) OVER ()::int AS n
    FROM pos_set_menu_item_slots link
    JOIN pos_menu_items sm ON sm.id = link.set_item_id AND sm.archived_at IS NULL
    JOIN pos_set_menu_slots slot ON slot.id = link.slot_id AND slot.archived_at IS NULL
    JOIN pos_set_menu_slot_items si ON si.slot_id = slot.id AND si.active
    JOIN pos_menu_items ci ON ci.id = si.menu_item_id AND ci.archived_at IS NULL
    WHERE slot.business_id = ANY(${ctx.businessIds}::uuid[]) AND ${search}
      AND EXISTS (SELECT 1 ${LINES} WHERE ${ctx.where} AND l.kind = 'SET' AND l.menu_item_id = sm.id)
      AND NOT EXISTS (SELECT 1 ${LINES} JOIN pos_ticket_lines p ON p.id = l.parent_line_id
        WHERE ${ctx.where} AND l.kind = 'COMPONENT' AND l.slot_id = slot.id AND l.menu_item_id = ci.id AND p.menu_item_id = sm.id)
    ORDER BY sm.name, slot.sort_order, slot.name, si.sort_order, ci.name LIMIT ${IDLE_ROWS}`);
  return { count: num(raw[0]?.n), rows: raw.map((r) => ({ menu: r.menu, slot: r.slot, component: r.component })) };
}

const idleCard = (count: number, hint: string): Card => ({ key: 'idle', label: 'Dönemde hiç seçilmeyen', value: count, kind: 'number', hint });
const idleTitle = (count: number) => `Dönemde hiç seçilmeyen${count > IDLE_ROWS ? ` (ilk ${IDLE_ROWS} / ${count})` : ''}`;

export async function optionSales(ctx: OptionReportCtx): Promise<ReportResult> {
  // Arama üst kalemin ürün adına da bakar ("Latte" yazınca Latte'de seçilenler).
  const search = ctx.q?.trim()
    ? sql`(${trMatch(sql`l.name`, ctx.q)} OR ${trMatch(sql`l.group_name`, ctx.q)} OR EXISTS (SELECT 1 FROM pos_ticket_lines pp WHERE pp.ticket_id = l.ticket_id AND pp.id = l.parent_line_id AND ${trMatch(sql`pp.name`, ctx.q)}))`
    : sql`TRUE`;
  const label = sql`COALESCE(l.group_name, 'Grupsuz') AS grp, l.name AS option, ${GROUP_TYPE} AS type`;
  const from = sql`${LINES} LEFT JOIN pos_option_groups g ON g.id = l.option_group_id
    WHERE ${ctx.where} AND l.kind IN ('OPTION', 'PORTION') AND ${tab(ctx.groupBy)} AND ${groupFilter(ctx, sql`l.option_group_id`)} AND ${search}`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT ${label},
      COALESCE(SUM(l.quantity), 0)::float8 AS quantity, COALESCE(SUM(${EXTRA}), 0)::float8 AS extra,
      COUNT(DISTINCT s.id)::int AS receipts, COUNT(DISTINCT l.parent_line_id)::int AS lines,
      array_agg(DISTINCT l.option_group_id::text) FILTER (WHERE l.option_group_id IS NOT NULL) AS groups,
      array_agg(DISTINCT l.option_id::text) FILTER (WHERE l.option_id IS NOT NULL) AS options
    ${from}
    GROUP BY 1, 2, 3 ORDER BY 1, quantity DESC, 2 LIMIT ${ctx.limit}`);
  const groupQty = new Map<string, number>();
  for (const r of raw) groupQty.set(String(r.grp), (groupQty.get(String(r.grp)) ?? 0) + num(r.quantity));
  // Şube sütunları: aynı satırların şube başına adedi.
  const rowKey = (r: Row) => [r.grp, r.option, r.type].join('\u0000');
  const perBranch = ctx.branches
    ? await ctx.tx.$queryRaw<Row[]>(sql`SELECT ${label}, s.branch_id::text AS br, COALESCE(SUM(l.quantity), 0)::float8 AS quantity ${from} GROUP BY 1, 2, 3, 4`)
    : [];
  const sold = new Map(perBranch.map((r) => [`${rowKey(r)}\u0000${r.br}`, qty(r.quantity)]));
  const active = new Set(perBranch.map((r) => String(r.br)));
  const branches = (ctx.branches ?? []).filter((b) => !b.archived || active.has(b.id));
  const single = (list: unknown) => (Array.isArray(list) && list.length === 1 ? String(list[0]) : null);
  const rows = raw.map((r) => ({
    // Aynı adlı grup ya da seçenek birden çok tanımdan geliyorsa tek kimlik yoktur.
    groupId: single(r.groups),
    optionId: single(r.options),
    optionIds: (r.options as string[] | null) ?? [],
    ...(single(r.groups) ? { _link: { slug: 'product-options', params: { optionGroups: single(r.groups)!, q: String(r.option).slice(0, 80) } } } : {}),
    ...Object.fromEntries(branches.map((b) => [`b_${b.id}`, sold.get(`${rowKey(r)}\u0000${b.id}`) ?? 0])),
    group: r.grp,
    option: r.option,
    type: TYPE_LABEL[String(r.type)] ?? r.type,
    quantity: qty(r.quantity),
    share: pct(num(r.quantity), groupQty.get(String(r.grp)) ?? 0),
    extra: num(r.extra),
    avgExtra: num(r.quantity) ? Math.round(num(r.extra) / num(r.quantity)) : 0,
    receipts: num(r.receipts),
  }));
  const total = rows.reduce((a, r) => a + r.quantity, 0);
  const extra = rows.reduce((a, r) => a + r.extra, 0);
  const top = [...rows].sort((a, b) => b.quantity - a.quantity)[0];
  const idle = await idleOptions(ctx);
  return {
    columns: [c('group', 'Seçim grubu'), c('option', 'Seçenek'), c('type', 'Tür'), c('quantity', 'Adet', 'number'), ...branches.map((b) => c(`b_${b.id}`, b.name, 'number')), c('share', 'Grup içi pay', 'percent'), c('extra', 'Ek ciro', 'money'), c('avgExtra', 'Ortalama ek fiyat', 'money'), c('receipts', 'Fiş', 'number')],
    rows,
    totals: rows.length ? { group: 'Toplam', quantity: qty(total), ...Object.fromEntries(branches.map((b) => [`b_${b.id}`, qty(rows.reduce((a, r) => a + num((r as Row)[`b_${b.id}`]), 0))])), extra, receipts: null } : null,
    cards: [
      { key: 'quantity', label: 'Seçim adedi', value: qty(total), kind: 'number' },
      { key: 'extra', label: 'Seçeneklerden ek ciro', value: extra, kind: 'money', hint: 'Porsiyon farkı dahil' },
      { key: 'top', label: 'En çok seçilen', value: top ? `${top.option} (${top.group})` : null, kind: 'text' },
      idleCard(idle.count, 'Etkin ürüne bağlı, açık seçenekler'),
    ],
    sections: [{ title: idleTitle(idle.count), columns: [c('group', 'Seçim grubu'), c('option', 'Seçenek'), c('type', 'Tür'), c('products', 'Bağlı ürün', 'number')], rows: idle.rows }],
    notes: ['Yalnız satış ekranında (POS) satılan ve tamamlanan fişler. Porsiyonun ek cirosu fiyat farkı × adettir; küçük boy eksi yazar.',
      '"Dönemde hiç seçilmeyen": arşivlenmemiş ve açık, en az bir etkin ürüne bağlı (ürün kartında gizlenmemiş) olduğu hâlde dönemde hiç seçilmeyen seçenekler. Menüden çıkarmak ya da öne almak için adaydır.'],
  };
}

export async function productOptions(ctx: OptionReportCtx): Promise<ReportResult> {
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`COALESCE(mi.name, p.name)`, ctx.q)} OR ${trMatch(sql`l.name`, ctx.q)})` : sql`TRUE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    WITH sold AS (
      SELECT pl.menu_item_id, COALESCE(SUM(pl.quantity), 0)::float8 AS qty
      FROM sales s JOIN pos_tickets t ON t.sale_id = s.id JOIN pos_ticket_lines pl ON pl.ticket_id = t.id AND pl.removed_at IS NULL
      JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${ctx.where} AND pl.kind IN ('ITEM', 'COMPONENT') AND pl.menu_item_id IS NOT NULL
      GROUP BY 1
    )
    SELECT COALESCE(mi.name, p.name) AS product, COALESCE(l.group_name, 'Grupsuz') AS grp, l.name AS option, ${GROUP_TYPE} AS type,
      COALESCE(SUM(l.quantity), 0)::float8 AS quantity, COALESCE(SUM(${EXTRA}), 0)::float8 AS extra,
      MAX(sold.qty)::float8 AS product_qty, BOOL_OR(p.kind = 'COMPONENT') AS in_set
    ${LINES}
    JOIN pos_ticket_lines p ON p.id = l.parent_line_id
    LEFT JOIN pos_menu_items mi ON mi.id = p.menu_item_id
    LEFT JOIN pos_option_groups g ON g.id = l.option_group_id
    LEFT JOIN sold ON sold.menu_item_id = p.menu_item_id
    WHERE ${ctx.where} AND l.kind IN ('OPTION', 'PORTION') AND ${tab(ctx.groupBy)} AND ${groupFilter(ctx, sql`l.option_group_id`)} AND ${search}
      ${ctx.reportGroupId ? sql`AND EXISTS (
        SELECT 1 FROM product_report_group_items gi
        WHERE gi.account_id = p.account_id AND gi.group_id = ${ctx.reportGroupId}::uuid AND gi.product_key = p.product_key
      )` : sql``}
    GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, quantity DESC LIMIT ${ctx.limit}`);
  const idle = await idleProductOptions(ctx);
  const rows = raw.map((r) => {
    const productQty = num(r.product_qty);
    // Seçim oranı: seçeneğin seçildiği ürün adedi / ürünün satılan adedi (tekrarlı seçimde 100'ü geçebilir).
    return {
      product: r.product,
      group: r.grp,
      option: r.option,
      type: TYPE_LABEL[String(r.type)] ?? r.type,
      quantity: qty(r.quantity),
      productQty: qty(productQty),
      rate: pct(num(r.quantity), productQty),
      extra: num(r.extra),
      inSet: !!r.in_set,
    };
  });
  return {
    columns: [c('product', 'Ürün'), c('group', 'Seçim grubu'), c('option', 'Seçenek'), c('type', 'Tür'), c('quantity', 'Adet', 'number'), c('productQty', 'Ürün adedi', 'number'), c('rate', 'Seçilme oranı', 'percent'), c('extra', 'Ek ciro', 'money'), c('inSet', 'Menüde de', 'bool')],
    rows,
    totals: rows.length ? { product: 'Toplam', quantity: qty(rows.reduce((a, r) => a + r.quantity, 0)), extra: rows.reduce((a, r) => a + r.extra, 0) } : null,
    cards: [
      { key: 'products', label: 'Seçenekli ürün', value: new Set(rows.map((r) => String(r.product))).size, kind: 'number' },
      { key: 'extra', label: 'Ek ciro', value: rows.reduce((a, r) => a + r.extra, 0), kind: 'money' },
      idleCard(idle.count, 'Dönemde satılan üründe, ürün × seçenek'),
    ],
    sections: [{ title: idleTitle(idle.count), columns: [c('product', 'Ürün'), c('group', 'Seçim grubu'), c('option', 'Seçenek'), c('type', 'Tür')], rows: idle.rows }],
    notes: ['Seçilme oranı: seçeneğin adedi / ürünün aynı dönemde satılan adedi (menü içinde satılanlar dahil).',
      '"Dönemde hiç seçilmeyen": dönemde satılan ürünün kartındaki (gizlenmemiş, açık) seçeneklerden o üründe bir kez bile seçilmeyenler.'],
  };
}

export async function setComponents(ctx: OptionReportCtx): Promise<ReportResult> {
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`p.name`, ctx.q)} OR ${trMatch(sql`l.name`, ctx.q)} OR ${trMatch(sql`l.slot_name`, ctx.q)})` : sql`TRUE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT COALESCE(mi.name, p.name) AS menu, COALESCE(l.slot_name, 'Bölümsüz') AS slot, l.name AS component,
      COALESCE(SUM(l.quantity), 0)::float8 AS quantity,
      COALESCE(SUM(ROUND(l.price_delta * l.quantity)), 0)::float8 AS delta,
      COALESCE(SUM(l.total), 0)::float8 AS revenue,
      COUNT(DISTINCT p.id)::int AS menus
    ${LINES}
    JOIN pos_ticket_lines p ON p.id = l.parent_line_id
    LEFT JOIN pos_menu_items mi ON mi.id = p.menu_item_id
    LEFT JOIN pos_set_menu_slots slot ON slot.account_id = l.account_id AND slot.id = l.slot_id
    WHERE ${ctx.where} AND l.kind = 'COMPONENT' AND ${search}
      AND ${ctx.activeOnly ? sql`slot.archived_at IS NULL AND mi.archived_at IS NULL` : sql`TRUE`}
    GROUP BY 1, 2, 3 ORDER BY 1, 2, quantity DESC LIMIT ${ctx.limit}`);
  const menuQty = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT COALESCE(mi.name, l.name) AS menu, COALESCE(SUM(l.quantity), 0)::float8 AS qty, COALESCE(SUM(sub.total), 0)::float8 AS revenue
    ${LINES} LEFT JOIN pos_menu_items mi ON mi.id = l.menu_item_id
    LEFT JOIN LATERAL (SELECT SUM(x.total) AS total FROM pos_ticket_lines x WHERE x.parent_line_id = l.id AND x.removed_at IS NULL) sub ON TRUE
    WHERE ${ctx.where} AND l.kind = 'SET'
      AND ${ctx.activeOnly ? sql`mi.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM pos_ticket_lines c JOIN pos_set_menu_slots slot ON slot.id = c.slot_id AND slot.account_id = c.account_id
        WHERE c.parent_line_id = l.id AND c.ticket_id = l.ticket_id AND c.removed_at IS NULL AND slot.archived_at IS NULL
      )` : sql`TRUE`} GROUP BY 1`);
  const setQty = new Map(menuQty.map((r) => [String(r.menu), num(r.qty)]));
  const slotQty = new Map<string, number>();
  for (const r of raw) slotQty.set(`${r.menu}|${r.slot}`, (slotQty.get(`${r.menu}|${r.slot}`) ?? 0) + num(r.quantity));
  const rows = raw.map((r) => ({
    menu: r.menu,
    slot: r.slot,
    component: r.component,
    quantity: qty(r.quantity),
    share: pct(num(r.quantity), slotQty.get(`${r.menu}|${r.slot}`) ?? 0),
    perMenu: setQty.get(String(r.menu)) ? Math.round((num(r.quantity) / setQty.get(String(r.menu))!) * 100) / 100 : null,
    delta: num(r.delta),
    revenue: num(r.revenue),
  }));
  const cards: Card[] = [
    { key: 'menus', label: 'Satılan menü', value: qty(menuQty.reduce((a, r) => a + num(r.qty), 0)), kind: 'number' },
    { key: 'revenue', label: 'Menü cirosu', value: menuQty.reduce((a, r) => a + num(r.revenue), 0), kind: 'money' },
    { key: 'delta', label: 'Fiyat farkı cirosu', value: rows.reduce((a, r) => a + r.delta, 0), kind: 'money', hint: 'Fark ödenen bileşenlerden' },
  ];
  const idle = await idleComponents(ctx);
  cards.push(idleCard(idle.count, 'Dönemde satılan menülerde, bölüm × bileşen'));
  // d1c: en çok ve en az seçilen bileşen yan yana (bölüm içinde seçilme payına göre).
  const ranked = rows.filter((r) => r.quantity > 0).sort((a, b) => b.share - a.share || b.quantity - a.quantity);
  if (ranked.length > 1) {
    const top = ranked[0];
    const low = ranked[ranked.length - 1];
    cards.push({ key: 'top', label: 'En çok seçilen bileşen', value: `${top.component} (${top.slot}, %${top.share})`, kind: 'text' });
    cards.push({ key: 'low', label: 'En az seçilen bileşen', value: `${low.component} (${low.slot}, %${low.share})`, kind: 'text' });
  }
  return {
    columns: [c('menu', 'Menü'), c('slot', 'Bölüm'), c('component', 'Bileşen'), c('quantity', 'Adet', 'number'), c('share', 'Bölüm içi pay', 'percent'), c('perMenu', 'Menü başına', 'number'), c('delta', 'Fiyat farkı', 'money'), c('revenue', 'Paylaştırılan ciro', 'money')],
    rows,
    totals: rows.length ? { menu: 'Toplam', quantity: qty(rows.reduce((a, r) => a + r.quantity, 0)), delta: rows.reduce((a, r) => a + r.delta, 0), revenue: rows.reduce((a, r) => a + r.revenue, 0) } : null,
    cards,
    sections: [{ title: idleTitle(idle.count), columns: [c('menu', 'Menü'), c('slot', 'Bölüm'), c('component', 'Bileşen')], rows: idle.rows }],
    notes: ['Menü fiyatı bileşenlere liste fiyatları oranında paylaştırılır; "Paylaştırılan ciro" bileşenin bu payı ve fiyat farkıdır. Satış sayıları raporunda bu adetler "Menü içinde" sütunundadır.',
      '"Dönemde hiç seçilmeyen": dönemde satılan set menünün bölümünde seçilebildiği (açık, arşivlenmemiş) hâlde hiç seçilmeyen bileşenler.'],
  };
}

export async function optionGroups(ctx: OptionReportCtx): Promise<ReportResult> {
  if (!ctx.businessIds.length) return { columns: [], rows: [] };
  const search = ctx.q?.trim() ? sql`(${trMatch(sql`g.name`, ctx.q)} OR EXISTS (SELECT 1 FROM pos_options o WHERE o.group_id = g.id AND ${trMatch(sql`o.name`, ctx.q)}))` : sql`TRUE`;
  const typeOf = sql`CASE WHEN g.kind = 'PORTION' THEN 'portion' WHEN g.min_select > 0 THEN 'required' ELSE 'optional' END`;
  const tabSql = ctx.groupBy === 'required' || ctx.groupBy === 'optional' || ctx.groupBy === 'portion' ? sql`${typeOf} = ${ctx.groupBy}` : sql`TRUE`;
  const usage = ctx.usage !== false;
  const used = usage
    ? sql`SELECT l.option_group_id AS gid, COALESCE(SUM(l.quantity), 0)::float8 AS qty, COALESCE(SUM(${EXTRA}), 0)::float8 AS extra, COUNT(DISTINCT l.parent_line_id)::int AS lines
      ${LINES} WHERE ${ctx.where} AND l.kind IN ('OPTION', 'PORTION') AND l.option_group_id IS NOT NULL GROUP BY 1`
    : sql`SELECT NULL::uuid AS gid, 0::float8 AS qty, 0::float8 AS extra, 0::int AS lines WHERE FALSE`;
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    WITH used AS (${used})
    SELECT g.id, g.name, ${typeOf} AS type, g.min_select, g.max_select, g.allow_repeat, g.archived_at IS NOT NULL AS archived, bz.name AS business,
      (SELECT COUNT(*) FROM pos_options o WHERE o.group_id = g.id AND o.archived_at IS NULL)::int AS options,
      (SELECT COUNT(*) FROM pos_menu_item_option_groups x JOIN pos_menu_items mi ON mi.id = x.item_id AND mi.archived_at IS NULL WHERE x.group_id = g.id)::int AS products,
      COALESCE(u.qty, 0)::float8 AS qty, COALESCE(u.extra, 0)::float8 AS extra, COALESCE(u.lines, 0)::int AS lines
    FROM pos_option_groups g JOIN businesses bz ON bz.id = g.business_id LEFT JOIN used u ON u.gid = g.id
    WHERE g.business_id = ANY(${ctx.businessIds}::uuid[]) AND ${tabSql} AND ${groupFilter(ctx, sql`g.id`)} AND ${search}
    ORDER BY g.archived_at IS NOT NULL, g.sort_order, g.name LIMIT ${ctx.limit}`);
  const multi = ctx.businessIds.length > 1;
  const rows = raw.map((r) => ({
    name: r.name,
    ...(multi ? { business: r.business } : {}),
    type: TYPE_LABEL[String(r.type)] ?? r.type,
    mode: num(r.max_select) === 1 ? 'Tekli' : 'Çoklu',
    limits: `${num(r.min_select)} / ${r.max_select === null ? 'sınırsız' : num(r.max_select)}${r.allow_repeat ? ' · tekrar' : ''}`,
    options: num(r.options),
    products: num(r.products),
    lines: num(r.lines),
    quantity: qty(r.qty),
    extra: num(r.extra),
    status: r.archived ? 'Arşivde' : 'Aktif',
  }));
  return {
    columns: [c('name', 'Seçim grubu'), ...(multi ? [c('business', 'İşletme')] : []), c('type', 'Tür'), c('mode', 'Seçim'), c('limits', 'En az / en çok'), c('options', 'Seçenek', 'number'), c('products', 'Ürün', 'number'),
      ...(usage ? [c('lines', 'Seçildiği kalem', 'number'), c('quantity', 'Seçim adedi', 'number'), c('extra', 'Ek ciro', 'money')] : []), c('status', 'Durum')],
    rows,
    cards: [
      { key: 'groups', label: 'Seçim grubu', value: rows.filter((r) => r.status === 'Aktif').length, kind: 'number' },
      { key: 'required', label: 'Zorunlu', value: rows.filter((r) => r.status === 'Aktif' && r.type === TYPE_LABEL.required).length, kind: 'number' },
      { key: 'optional', label: 'İsteğe bağlı', value: rows.filter((r) => r.status === 'Aktif' && r.type === TYPE_LABEL.optional).length, kind: 'number' },
      { key: 'unused', label: 'Ürüne bağlı olmayan', value: rows.filter((r) => r.status === 'Aktif' && r.products === 0).length, kind: 'number', hint: 'Satış ekranında hiç görünmez' },
      ...(usage ? [{ key: 'idle', label: 'Dönemde hiç seçilmeyen', value: rows.filter((r) => r.status === 'Aktif' && r.products > 0 && r.quantity === 0).length, kind: 'number' as const }] : []),
    ],
    notes: [usage ? 'Tanımlar bugünkü haliyle; seçim adedi ve ek ciro seçilen dönemin tamamlanmış satış ekranı fişlerinden.' : 'Tanımlar bugünkü haliyle (tarih gerekmez). Seçilme sayısını görmek için "Dönem kullanımını göster"i açın.'],
  };
}
