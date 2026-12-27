/**
 * Kasa raporunun ürün satış listesi ve kurye özeti.
 * Ürün listesi `report()` satırlarından hesaplanır: süzgeç ve ciro aynıdır.
 * Listeler gün sonu kapanışında (Z) hesaplanmaz; hataları kapanışı durduramaz.
 * `sessionId` yalnız içeride kullanılır, uçlarda kabul edilmez; birden çok kasa
 * geldiğinde açılacaktır (çok kasa işi, 5. dilim).
 * Uzun aralıkta binlerce fiş vardır: satırlar kimlik listesiyle değil, şube ve
 * tarih birleşimiyle tek sorguda okunur.
 * Farklı para birimleri toplanmaz: listede birden çok birim varsa bütün tutarlar
 * null gelir, adetler kalır, her birimin toplamı `currencyTotals` içindedir.
 */
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { carrier, LABELS } from '../delivery/workflow';
import { isFeeItem } from '../delivery-fee';
import { optionNote } from '../mirror';
import { optionItems } from './option-items';
import { currencyCode, resolve } from '../../sales/currency';
import type { ReportCourierList, ReportCourierMoney, ReportProduct, ReportProductList, ReportReconcile } from '../printing/print-types';
import { groupBy, inState, inTables, net, staffLabels, type Period, type report, type ReportScope, type StaffRef } from './report';
import { money, sum } from './rules';
import { lateTills } from './session-day';

type Rows = Awaited<ReturnType<typeof report>>['rows'];

export interface OptionLine {
  ticketId: string;
  kind: string;
  name: string;
  groupName: string | null;
  productKey: string;
  quantity: number;
  /** Satış kaydında ayrı kalemi var. */
  asSaleLine: boolean;
  parentId: string;
  parentName: string;
  parentKey: string;
  parentCategory: string | null;
}

export interface RefundDoc {
  saleId: string;
  /** İade edilen kalemler ve (tutarı ayrı yazılmayan) menü bileşenleri. */
  lines: { name: string; productKey: string; quantity: number; amount: number | null }[];
}

const NO_CATEGORY = 'Kategorisiz';
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'tr');
/** Karışık birimde tutarlar yan yana konamaz, sıra adadır. */
const byNet = (a: { net: number | null; name: string }, b: { net: number | null; name: string }) => (b.net ?? 0) - (a.net ?? 0) || byName(a, b);
const ticketOf = (externalId: string) => externalId.split(':')[0];

interface Entry {
  category: string;
  /** İade adı yalnız satış adı yoksa kullanılır; adlar değiştiyse son satışınki geçer. */
  name: string;
  nameRank: number;
  unit: ReportProduct['unit'];
  quantity: number;
  treat: number;
  total: number;
  returned: number;
  returnedTotal: number;
  options: Map<string, { group: string | null; name: string; quantity: number; total: number }>;
  fee: boolean;
}

const RECONCILE = ['items', 'returned', 'service', 'nonRevenue', 'revenue', 'difference'] as const;
function reconcile(rows: Rows): ReportReconcile {
  const itemTotal = (type: string) => money(sum(rows, r => r.type === type ? sum(r.items, i => i.total) : 0));
  const signed = (value: (r: Rows[number]) => number) => money(sum(rows, r => r.type === 'RETURN' ? -value(r) : value(r)));
  const [items, returned] = [itemTotal('SALE'), itemTotal('RETURN')];
  const service = signed(r => r.serviceCharge);
  const nonRevenue = signed(r => r.nonRevenueTotal);
  const revenue = money(sum(rows, net));
  return { items, returned, service, nonRevenue, revenue, difference: money(revenue - (items - returned + service - nonRevenue)) };
}

/** `setting`: işletmenin bugünkü birimi; yalnız satış yoksa kullanılır. */
export function productList(rows: Rows, optionLines: OptionLine[], refundDocs: RefundDoc[], units: Map<string, string>, setting: string): ReportProductList {
  const info = resolve(rows.map(r => r.currency), [setting]);
  const mixed = info.currencies.length > 1;
  const amountOf = (value: number) => mixed ? null : money(value);
  const entries = new Map<string, Entry>();
  const entryOf = (category: string | null, key: string | null, name: string) => {
    const group = category ?? NO_CATEGORY;
    const id = JSON.stringify([group, key || name]);
    let entry = entries.get(id);
    if (!entry) {
      const unit = units.get(key ?? '');
      entry = { fee: isFeeItem({ productKey: key }), category: group, name, nameRank: -1, unit: unit === 'KG' || unit === 'LODGING' ? unit : 'PIECE',
        quantity: 0, treat: 0, total: 0, returned: 0, returnedTotal: 0, options: new Map() };
      entries.set(id, entry);
    }
    return entry;
  };
  const rename = (entry: Entry, name: string, rank: number) => {
    if (rank > entry.nameRank || (rank === entry.nameRank && name < entry.name)) Object.assign(entry, { name, nameRank: rank });
  };

  // Adisyondaki seçenek satırları: fiş ve üst satır başına.
  const byTicket = new Map<string, OptionLine[]>();
  for (const line of optionLines) byTicket.set(line.ticketId, [...(byTicket.get(line.ticketId) ?? []), line]);
  /** "Latte (Büyük)" → "Latte": boy, ürünün altında ayrı satırdır. */
  const baseName = (lines: OptionLine[], key: string | null, name: string) => {
    const portions = new Map<string, string[]>();
    for (const l of lines) if (l.kind === 'PORTION' && l.parentKey === key && l.parentName === name) portions.set(l.parentId, [...(portions.get(l.parentId) ?? []), l.name]);
    for (const names of portions.values()) {
      const tail = ` (${names.join(', ')})`;
      if (name.endsWith(tail) && name.length > tail.length) return name.slice(0, -tail.length);
    }
    return name;
  };

  const docs = new Map(refundDocs.map(d => [d.saleId, d.lines]));
  for (const sale of rows) {
    const lines = byTicket.get(ticketOf(sale.externalId)) ?? [];
    if (sale.type === 'RETURN') {
      const open = [...(docs.get(sale.id) ?? [])];
      for (const item of sale.items) {
        // Seçeneğin iadesi satıştaki gibi üst ürünün tutarındadır; notu üst ürünün adıyla başlar.
        const parent = lines.find(l => l.asSaleLine && l.productKey === item.productKey && item.note?.startsWith(`${optionNote(l.parentName)} · `));
        if (parent) {
          const entry = entryOf(parent.parentCategory, parent.parentKey, parent.parentName);
          rename(entry, baseName(lines, parent.parentKey, parent.parentName), 0);
          entry.returnedTotal += item.total;
          continue;
        }
        // Stoğa alınmayan iadede kalem adedi 0 yazılır; gerçek adet iade belgesindedir.
        const same = (l: RefundDoc['lines'][number]) => l.productKey === item.productKey && l.name === item.name;
        let at = open.findIndex(l => same(l) && l.amount === item.total);
        if (at < 0) at = open.findIndex(same);
        const [line] = at < 0 ? [] : open.splice(at, 1);
        const entry = entryOf(item.category, item.productKey, item.name);
        rename(entry, baseName(lines, item.productKey, item.name), 0);
        entry.returned += line ? Number(line.quantity) : Number(item.quantity);
        entry.returnedTotal += item.total;
      }
      continue;
    }
    const chosen = optionItems(sale.items, lines.filter(l => l.asSaleLine));
    const addOption = (line: OptionLine, total: number) => {
      const { options } = entryOf(line.parentCategory, line.parentKey, line.parentName);
      const key = JSON.stringify([line.groupName, line.name]);
      const option = options.get(key) ?? { group: line.groupName, name: line.name, quantity: 0, total: 0 };
      option.quantity += line.quantity;
      option.total += total;
      options.set(key, option);
    };
    for (const item of sale.items) {
      const quantity = Number(item.quantity);
      const line = chosen.get(item);
      if (line) {
        const parent = entryOf(line.parentCategory, line.parentKey, line.parentName);
        rename(parent, baseName(lines, line.parentKey, line.parentName), +sale.soldAt);
        parent.total += item.total;
        addOption(line, item.total);
        continue;
      }
      const entry = entryOf(item.category, item.productKey, item.name);
      rename(entry, baseName(lines, item.productKey, item.name), +sale.soldAt);
      entry.quantity += quantity;
      if (item.treat) entry.treat += quantity;
      entry.total += item.total;
    }
    // Ücretsiz seçenek ve porsiyonun satış kalemi yoktur; adedi adisyondan okunur.
    for (const line of lines) if (!line.asSaleLine) addOption(line, 0);
  }

  const groups = new Map<string, ReportProduct[]>();
  // Teslimat ücreti ayrı satırdır; tutarı toplanır, ürün adedine girmez.
  const fees = new Set<ReportProduct>();
  for (const e of entries.values()) {
    const options = [...e.options.values()].map(o => ({ ...o, quantity: round3(o.quantity), total: amountOf(o.total) }))
      .sort((a, b) => b.quantity - a.quantity || byName(a, b));
    const product: ReportProduct = { name: e.name, unit: e.unit, quantity: round3(e.quantity), treatQuantity: round3(e.treat), total: amountOf(e.total),
      returnedQuantity: round3(e.returned), returnedTotal: amountOf(e.returnedTotal), net: amountOf(e.total - e.returnedTotal), options };
    if (e.fee) fees.add(product);
    groups.set(e.category, [...(groups.get(e.category) ?? []), product]);
  }
  const amount = (products: ReportProduct[], weighed: boolean) => round3(sum(products, p => !fees.has(p) && (p.unit === 'KG') === weighed ? p.quantity : 0));
  const categories = [...groups].map(([name, products]) => {
    const total = amountOf(sum(products, p => p.total ?? 0));
    const returnedTotal = amountOf(sum(products, p => p.returnedTotal ?? 0));
    return { name, pieces: amount(products, false), kg: amount(products, true), total, returnedTotal, net: amountOf((total ?? 0) - (returnedTotal ?? 0)), products: products.sort(byNet) };
  }).sort(byNet);

  return { ...info, pieces: round3(sum(categories, c => c.pieces)), kg: round3(sum(categories, c => c.kg)), categories,
    reconcile: mixed ? Object.fromEntries(RECONCILE.map(k => [k, null])) as Record<typeof RECONCILE[number], null> : reconcile(rows),
    currencyTotals: mixed ? info.currencies.map(currency => {
      const own = reconcile(rows.filter(r => currencyCode(r.currency) === currency));
      return { currency, net: money(own.items - own.returned), ...own };
    }) : [] };
}

async function loadProducts(tx: Tx, p: Period, rows: Rows, setting: string, ticketState?: ReportScope['ticketState']) {
  const branchId = p.site.id;
  if (!rows.length) return productList(rows, [], [], new Map(), setting);
  // Eski fişin bu aralıktaki iadesi için de boy ve seçenek satırları gerekir: iki boy tek üründür, adı boysuz yazılır; seçenek üst ürününe eklenir.
  const optionLines = await tx.$queryRaw<OptionLine[]>(Prisma.sql`
    SELECT l.ticket_id AS "ticketId", l.kind, l.name, l.group_name AS "groupName", l.product_key AS "productKey",
      l.quantity::float8 AS quantity, l.as_sale_line AS "asSaleLine",
      u.id AS "parentId", u.name AS "parentName", u.product_key AS "parentKey", u.category_name AS "parentCategory"
    FROM (
      SELECT id, account_id FROM pos_tickets
      WHERE branch_id = ${branchId}::uuid AND ${ticketState === 'OPEN' ? Prisma.sql`status = 'OPEN'` : Prisma.sql`closed_at >= ${p.from} AND closed_at < ${p.to}`}
      UNION ALL
      SELECT DISTINCT r.ticket_id, r.account_id
      FROM pos_refunds r
      JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
      JOIN pos_tickets o ON o.id = r.ticket_id AND o.account_id = r.account_id
      WHERE r.branch_id = ${branchId}::uuid AND s.sold_at >= ${p.from} AND s.sold_at < ${p.to}
        AND (o.closed_at IS NULL OR o.closed_at < ${p.from} OR o.closed_at >= ${p.to})
    ) t
    JOIN pos_ticket_lines l ON l.ticket_id = t.id AND l.account_id = t.account_id
    JOIN pos_ticket_lines u ON u.id = l.parent_line_id AND u.account_id = l.account_id
    WHERE l.removed_at IS NULL AND l.kind IN ('PORTION', 'OPTION')
    ORDER BY l.ticket_id, l.sort_order, l.created_at, l.id
  `);
  const refundDocs = await tx.$queryRaw<RefundDoc[]>(Prisma.sql`
    SELECT r.sale_id AS "saleId", r.lines || COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', c.name, 'productKey', c.product_key, 'quantity', ROUND(c.quantity * (x ->> 'quantity')::numeric / u.quantity, 3), 'amount', NULL) ORDER BY c.sort_order, c.id)
      FROM jsonb_array_elements(r.lines) x
      JOIN pos_ticket_lines u ON u.id = (x ->> 'lineId')::uuid AND u.account_id = r.account_id AND u.kind = 'SET' AND u.quantity > 0
      JOIN pos_ticket_lines c ON c.parent_line_id = u.id AND c.account_id = u.account_id AND c.kind = 'COMPONENT' AND c.removed_at IS NULL
    ), '[]'::jsonb) AS lines
    FROM pos_refunds r
    JOIN sales s ON s.id = r.sale_id AND s.branch_id = r.branch_id
    WHERE r.branch_id = ${branchId}::uuid AND s.sold_at >= ${p.from} AND s.sold_at < ${p.to}
  `);
  const units = await tx.posMenuItem.findMany({ where: { businessId: p.site.businessId, saleUnit: { not: 'PIECE' } }, select: { productKey: true, saleUnit: true } });
  return productList(rows, optionLines, refundDocs, new Map(units.map(u => [u.productKey, u.saleUnit])), setting);
}

const ACTIVE = ['CALLED', 'HANDOVER', 'ARRIVED'];
const KINDS = ['MEMBER', 'CARRIER', 'PLATFORM', 'UNASSIGNED'] as const;
type Money = Omit<ReportCourierMoney, 'currency'>;
type CourierRow = Omit<ReportCourierList['rows'][number], keyof Money> & Money;
interface ShiftRef { membershipId: string | null; name: string | null; shiftAt: Date | null }
interface DeliveryRow extends ShiftRef { status: string; courier: string; paymentChannel: string; createdAt: Date; completedAt: Date | null; total: number; currency: string | null }
type CourierOf = { courier: string; person: StaffRef | null };

export async function courierList(tx: Tx, p: Period, filter: ReportScope, setting: string): Promise<ReportCourierList> {
  const branchId = p.site.id;
  const { memberId, terminalId, tables, ticketState } = filter;
  // Vardiya nakdi terminale, salona ya da adisyon durumuna bölünemez; bu süzgeçlerde boş gösterilir.
  const partial = !!terminalId || !!tables || !!ticketState;
  const unit = (code: string | null) => currencyCode(code || setting);
  const range = { gte: p.from, lt: p.to };
  const deliveries = await tx.$queryRaw<DeliveryRow[]>(Prisma.sql`
    SELECT d.status, d.courier, d.payment_channel AS "paymentChannel", d.created_at AS "createdAt", d.completed_at AS "completedAt", t.total, x.currency,
      c.membership_id AS "membershipId", c.name, c.created_at AS "shiftAt"
    FROM pos_deliveries d
    JOIN pos_tickets t ON t.id = d.ticket_id AND t.account_id = d.account_id
    LEFT JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id
    WHERE d.branch_id = ${branchId}::uuid AND d.courier <> 'PICKUP'
      AND ((d.status = 'DELIVERED' AND t.closed_at >= ${p.from} AND t.closed_at < ${p.to})
        OR (d.status = 'FAILED' AND d.completed_at >= ${p.from} AND d.completed_at < ${p.to})
        OR d.status IN (${Prisma.join(ACTIVE)}))
      ${terminalId ? Prisma.sql`AND t.terminal_id = ${terminalId}::uuid` : Prisma.empty}
      ${memberId ? Prisma.sql`AND c.membership_id = ${memberId}::uuid` : Prisma.empty}
      ${inTables(Prisma.sql`t.table_id`, tables)}
      ${inState(Prisma.sql`t.status`, ticketState)}
  `);
  // Eldeki nakit rapor anına, devredilen nakit bu aralıkta kapanan vardiyalara aittir.
  // Süresi dolan kasaya yapılan devir, hangi gün yapılırsa yapılsın o kasanın son anına yazılır (docs/pos-8.md).
  const late = partial ? [] : await lateTills(tx, p.site, p.from, p.to);
  const own = late.filter(s => s.limit > p.from && s.limit <= p.to);
  const shifts = partial ? [] : (await tx.posCourierShift.findMany({
    where: { branchId, membershipId: memberId, OR: [{ closedAt: null }, { closedAt: range },
      ...own.map(s => ({ closedAt: { gte: s.limit, ...(s.closedAt && { lte: s.closedAt }) } }))] },
    select: { id: true, membershipId: true, name: true, createdAt: true, cash: true, closedAt: true },
  })).filter(({ closedAt: at }) => {
    const till = at && late.find(s => at >= s.limit && at >= s.openedAt && (!s.closedAt || at <= s.closedAt));
    return !till || own.includes(till);
  });
  // Vardiya nakdinin birimi saklanmaz; nakdi oluşturan teslimatların satışından okunur.
  const cashUnits = groupBy(shifts.some(s => s.cash) ? await tx.$queryRaw<{ shiftId: string; currency: string; total: number }[]>(Prisma.sql`
    SELECT c.id AS "shiftId", x.currency, SUM(t.total)::float8 AS total
    FROM pos_courier_shifts c
    JOIN pos_deliveries d ON d.shift_id = c.id AND d.account_id = c.account_id AND d.status = 'DELIVERED' AND d.payment_channel = 'CASH'
    JOIN pos_tickets t ON t.id = d.ticket_id AND t.account_id = d.account_id
    JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id
    WHERE c.branch_id = ${branchId}::uuid AND d.branch_id = ${branchId}::uuid AND c.id = ANY(${shifts.map(s => s.id)}::uuid[])
    GROUP BY c.id, x.currency
  `) : [], u => u.shiftId);
  const shiftCash = (s: typeof shifts[number]) => {
    const parts = (cashUnits.get(s.id) ?? []).map(u => ({ currency: currencyCode(u.currency), cash: Number(u.total) }));
    // Teslimatı bulunmayan nakit (eski kayıt) vardiyanın tek birimine, o da yoksa işletmenin birimine yazılır.
    const rest = s.cash - sum(parts, u => u.cash);
    if (rest) parts.push({ currency: parts.length === 1 ? parts[0].currency : unit(null), cash: rest });
    return parts;
  };
  const returns = await tx.$queryRaw<({ total: number; courier: string; currency: string } & ShiftRef)[]>(Prisma.sql`
    SELECT s.total, s.currency, d.courier, c.membership_id AS "membershipId", c.name, c.created_at AS "shiftAt"
    FROM sales s
    JOIN sales_sources o ON o.id = s.source_id AND o.kind = 'POS'
    JOIN pos_deliveries d ON d.account_id = s.account_id AND d.branch_id = s.branch_id AND d.ticket_id::text = split_part(s.external_id, ':', 1)
    JOIN pos_tickets t ON t.id = d.ticket_id
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id
    WHERE s.branch_id = ${branchId}::uuid AND s.type = 'RETURN' AND s.status = 'COMPLETED'
      AND s.sold_at >= ${p.from} AND s.sold_at < ${p.to} AND d.status = 'DELIVERED' AND d.courier <> 'PICKUP'
      ${terminalId ? Prisma.sql`AND t.terminal_id = ${terminalId}::uuid` : Prisma.empty}
      ${memberId ? Prisma.sql`AND c.membership_id = ${memberId}::uuid` : Prisma.empty}
      ${inTables(Prisma.sql`t.table_id`, tables)}
      ${inState(Prisma.sql`t.status`, ticketState)}
  `);

  const personOf = (r: ShiftRef): StaffRef | null => r.membershipId ? { id: r.membershipId, name: r.name, at: r.shiftAt! } : null;
  const jobs = deliveries.map(d => ({ d, of: { courier: d.courier, person: personOf(d) } }));
  const refunds = returns.map(r => ({ r, of: { courier: r.courier, person: personOf(r) } }));
  // Teslimatı ve nakdi olmayan kapanmış vardiya satır açmaz.
  const visible = shifts.filter(s => !s.closedAt || s.cash).map(s => ({ s, of: { courier: 'OWN', person: personOf({ ...s, shiftAt: s.createdAt }) } }));
  const { label } = staffLabels([...jobs, ...refunds, ...visible].flatMap(x => x.of.person ? [x.of.person] : []));

  const rows = new Map<string, CourierRow & { minutes: number }>();
  const rowOf = ({ courier, person }: CourierOf) => {
    const kind: CourierRow['kind'] = person ? 'MEMBER' : carrier(courier) ? 'CARRIER' : courier === 'PLATFORM' ? 'PLATFORM' : 'UNASSIGNED';
    const key = kind + ':' + (person ? person.id : kind === 'CARRIER' ? courier : '');
    let row = rows.get(key);
    if (!row) {
      const name = person ? label(person).name : kind === 'CARRIER' ? LABELS[courier] ?? courier : kind === 'PLATFORM' ? 'Platform kuryesi' : 'Kurye seçilmemiş';
      const cash = person && !partial ? 0 : null;
      row = { kind, index: 0, name, delivered: 0, total: 0, cash: 0, card: 0, online: 0, returnedTotal: 0, failed: 0, active: 0, averageMinutes: null,
        cashOnHand: cash, cashHandedOver: cash, minutes: 0 };
      rows.set(key, row);
    }
    return row;
  };
  const byCurrency = new Map<string, Money>();
  /** Tutarı hem kuryenin satırına hem biriminin toplamına yazar; karışık birimde satırdaki tutar gösterilmez. */
  const add = (row: CourierRow, currency: string, field: keyof Money, value: number) => {
    let own = byCurrency.get(currency);
    if (!own) {
      const cash = partial ? null : 0;
      own = { total: 0, cash: 0, card: 0, online: 0, returnedTotal: 0, cashOnHand: cash, cashHandedOver: cash };
      byCurrency.set(currency, own);
    }
    row[field]! += value;
    own[field]! += value;
  };
  for (const { d, of } of jobs) {
    const row = rowOf(of);
    if (d.status === 'FAILED') row.failed++;
    else if (d.status !== 'DELIVERED') row.active++;
    else {
      row.delivered++;
      add(row, unit(d.currency), 'total', d.total);
      add(row, unit(d.currency), d.paymentChannel === 'CASH' ? 'cash' : d.paymentChannel === 'CARD' ? 'card' : 'online', d.total);
      row.minutes += (+(d.completedAt ?? d.createdAt) - +d.createdAt) / 60000;
    }
  }
  for (const { r, of } of refunds) add(rowOf(of), unit(r.currency), 'returnedTotal', r.total);
  for (const { s, of } of visible) {
    const row = rowOf(of);
    for (const part of shiftCash(s)) add(row, part.currency, s.closedAt ? 'cashHandedOver' : 'cashOnHand', part.cash);
  }

  const info = resolve([...byCurrency.keys()], [setting]);
  const mixed = info.currencies.length > 1;
  const list = [...rows.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (mixed ? 0 : b.total - a.total) || byName(a, b));
  const total = (value: (r: CourierRow) => number | null) => money(sum(list, r => value(r) ?? 0));
  const amount = (value: (r: CourierRow) => number | null) => mixed ? null : total(value);
  const blank = mixed ? { total: null, cash: null, card: null, online: null, returnedTotal: null, cashOnHand: null, cashHandedOver: null } : {};
  return {
    ...info,
    rows: list.map(({ minutes, ...r }, i) => ({ ...r, ...blank, index: i + 1, averageMinutes: r.delivered ? Math.round(minutes / r.delivered) : null })),
    totals: { delivered: total(r => r.delivered), total: amount(r => r.total), cash: amount(r => r.cash), card: amount(r => r.card), online: amount(r => r.online),
      returnedTotal: amount(r => r.returnedTotal), failed: total(r => r.failed), active: total(r => r.active),
      cashOnHand: partial ? null : amount(r => r.cashOnHand), cashHandedOver: partial ? null : amount(r => r.cashHandedOver),
      currencyTotals: mixed ? info.currencies.map(currency => {
        const own = byCurrency.get(currency)!;
        for (const value of Object.values(own)) money(value ?? 0);
        return { currency, ...own };
      }) : [] },
  };
}

/**
 * `rows` aynı aralığın `report()` satırlarıdır. `memberId` yalnız süzgeçte seçilen
 * kişidir; "Vardiyam" görünümünün kendi kişisi kurye bölümünü daraltmaz.
 * Şubede tek kasa varken bir kasa oturumu kendi açılış-kapanış aralığıdır.
 * `setting` işletmenin bugünkü para birimidir.
 */
export async function reportLists(tx: Tx, p: Period, rows: Rows, setting: string, filter: ReportScope & { sessionId?: string }) {
  const { sessionId, ...rest } = filter;
  let range = p;
  if (sessionId) {
    const session = await tx.posDrawerSession.findFirst({ where: { id: sessionId, branchId: p.site.id }, select: { openedAt: true, closedAt: true } });
    if (!session) throw new NotFoundException('Kasa kaydı bulunamadı.');
    range = { ...p, from: session.openedAt, to: session.closedAt ?? p.to };
    rows = rows.filter(r => r.soldAt >= range.from && r.soldAt < range.to);
  }
  return { products: await loadProducts(tx, range, rows, setting, rest.ticketState), couriers: await courierList(tx, range, rest, setting) };
}

/** Fişe yalnız seçilen kategoriler girer; ciroya geçiş listenin tamamına aittir. */
export function selectCategories(list: ReportProductList, names?: string[] | null): ReportProductList {
  if (!names?.length) return list;
  const categories = list.categories.filter(c => names.includes(c.name));
  return { ...list, categories, pieces: round3(sum(categories, c => c.pieces)), kg: round3(sum(categories, c => c.kg)) };
}
