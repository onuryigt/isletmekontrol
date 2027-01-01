/**
 * Şubeler yan yana üç ağ raporu: sayım farkı, KDV ve fatura. Satır kalemdir
 * (ürün, KDV oranı, cari), sütunlar şubelerdir (`b_<şube>`), son sütun toplam.
 * Her hücre o şubenin tek başına açılan raporundaki değerin aynısıdır; tutarlar
 * şubede hesaplanıp toplanır, ağ toplamı yeniden hesaplanmaz.
 *
 * Sayım farkı ve fatura satış izninin yanında kendi iznini ister ve yalnız o
 * iznin kapsadığı, modülü açık şubeleri gösterir. Bu tutarlar kendi para
 * birimini saklamaz; işletmenin ayarındaki birimdedir.
 */
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { trMatch } from '../db/tr-search';
import type { NetworkCtx, NetworkResult } from './network-reports';
import type { DayRange, ScopeBranch } from './sales-reports.service';
import { RECEIPT_VAT } from './vat-figures';

const sql = Prisma.sql;
type Row = Record<string, unknown>;
type Kind = 'money' | 'number';
const num = (v: unknown) => Number(v ?? 0);
const qty = (v: number) => Math.round(v * 1000) / 1000;
const c = (key: string, label: string, kind: 'text' | Kind = 'text') => ({ key, label, kind });
/** Ekrandaki en çok satır; dosyaya hepsi yazılır. */
const MAX_ROWS = 2000;
const TRUNCATED = `İlk ${MAX_ROWS} satır gösteriliyor; toplamlar bütün satırları kapsar. Hepsi için Excel'i kullanın.`;

export type SideReport = 'branch-count-diff' | 'branch-vat' | 'branch-invoices';
export interface SideCtx extends NetworkCtx {
  /** Satış dışı tutarlı rapor: aralık ve verilen şubelerin işletme ayarındaki tek para birimi (karışıksa 409). */
  settingsRange(maxDays: number, branches: ScopeBranch[]): DayRange;
  /** Şube başına satış KDV'si; kasa özetinin hesabı. */
  vatByBranch(range: DayRange): Promise<{ rows: Map<string, Row>; rates: number[] }>;
}

interface Cell {
  /** Satırın kimliği. */
  id: string;
  /** Satırın sabit sütunları. */
  head: Row;
  branchId: string;
  value: number;
}

/** Hücrelerden şube sütunlu satırlar ve toplam satırı. */
function pivot(branches: ScopeBranch[], cells: Cell[], kind: Kind) {
  const round = kind === 'number' ? qty : (v: number) => v;
  const empty = (): Row => Object.fromEntries([...branches.map((b) => [`b_${b.id}`, 0]), ['total', 0]]);
  const add = (row: Row, cell: Cell) => {
    for (const key of [`b_${cell.branchId}`, 'total']) row[key] = round(num(row[key]) + cell.value);
  };
  const rows = new Map<string, Row>();
  const totals = empty();
  for (const cell of cells) {
    const row = rows.get(cell.id) ?? rows.set(cell.id, { ...cell.head, ...empty() }).get(cell.id)!;
    add(row, cell);
    add(totals, cell);
  }
  return { rows: [...rows.values()], totals, columns: [...branches.map((b) => c(`b_${b.id}`, b.name, kind)), c('total', 'Toplam', kind)] };
}

const chartOf = (branches: ScopeBranch[], totals: Row, name: string, kind: Kind): NetworkResult['chart'] =>
  branches.length > 1 ? { labels: branches.map((b) => b.name), series: [{ name, values: branches.map((b) => num(totals[`b_${b.id}`])) }], kind } : undefined;

/** Ek iznin kapsadığı, modülü açık şubeler; hiç yoksa rapor açılmaz. */
function permitted(ctx: NetworkCtx, permission: 'STOCK_VIEW' | 'FINANCE_VIEW', module: 'STOCK' | 'FINANCE', message: string): ScopeBranch[] {
  const list = ctx.scope.branches.filter((b) => ctx.access.coversBranch(permission, { id: b.id, businessId: b.businessId }) && !ctx.access.moduleBlockedAt(module, b.id));
  if (!list.length || !ctx.access.moduleEnabled(module)) throw new ForbiddenException(message);
  return list;
}

// ---------------------------------------------------------------------------
// Sayım farkı
// ---------------------------------------------------------------------------

export async function branchCountDiff(ctx: SideCtx): Promise<NetworkResult> {
  const covered = permitted(ctx, 'STOCK_VIEW', 'STOCK', 'Stok sayımlarını görme yetkiniz yok.');
  const byQuantity = ctx.q.measure === 'quantity';
  const range = ctx.settingsRange(366, covered);
  const parts = [
    sql`c.branch_id = ANY(${covered.map((b) => b.id)}::uuid[])`, sql`c.status = 'APPROVED'`, sql`c.archived_at IS NULL`,
    sql`c.count_date BETWEEN ${range.fromDay}::date AND ${range.toDay}::date`, sql`l.correction IS NOT NULL`,
  ];
  if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(sql`p.name`, ctx.q.q)} OR ${trMatch(sql`p.code`, ctx.q.q)})`);
  const counted = sql`JOIN stock_count_lines l ON l.count_id = c.id JOIN stock_products p ON p.id = l.product_id`;
  // Satır tutarı sayım onayındaki gibi satır satır kuruşa yuvarlanır.
  const amount = sql`ROUND(l.correction * l.unit_cost)`;
  const lineSums = await ctx.tx.$queryRaw<{ br: string; id: string; quantity: number; amount: number; shortage: number; surplus: number; uncosted: number }[]>(sql`
    SELECT c.branch_id AS br, l.product_id AS id, SUM(l.correction)::float8 AS quantity, COALESCE(SUM(${amount}), 0)::float8 AS amount,
      COALESCE(SUM(${amount}) FILTER (WHERE l.correction < 0), 0)::float8 AS shortage, COALESCE(SUM(${amount}) FILTER (WHERE l.correction > 0), 0)::float8 AS surplus,
      COUNT(*) FILTER (WHERE l.unit_cost IS NULL AND l.correction <> 0)::int AS uncosted
    FROM stock_counts c ${counted} WHERE ${Prisma.join(parts, ' AND ')} GROUP BY 1, 2`);
  const countRows = await ctx.tx.$queryRaw<{ br: string; counts: number }[]>(sql`
    SELECT c.branch_id AS br, COUNT(*)::int AS counts FROM stock_counts c
    WHERE c.id IN (SELECT c.id FROM stock_counts c ${counted} WHERE ${Prisma.join(parts, ' AND ')}) GROUP BY 1`);
  const perBranch = new Map(countRows.map(({ br, counts }) => {
    const own = lineSums.filter((r) => r.br === br);
    const sum = (key: 'amount' | 'shortage' | 'surplus' | 'uncosted') => own.reduce((a, r) => a + num(r[key]), 0);
    return [br, { counts: num(counts), amount: sum('amount'), shortage: sum('shortage'), surplus: sum('surplus'), uncosted: sum('uncosted') }];
  }));
  const lines = lineSums.filter((r) => num(r.quantity) !== 0 || num(r.amount) !== 0);
  const branches = covered.filter((b) => !b.archived || perBranch.has(b.id));
  const products = new Map((await ctx.tx.stockProduct.findMany({
    where: { id: { in: [...new Set(lines.map((r) => r.id))] } }, select: { id: true, name: true, archivedAt: true, unitId: true, category: { select: { name: true } } },
  })).map((p) => [p.id, p]));
  const units = new Map((await ctx.tx.stockUnit.findMany({ select: { id: true, abbreviation: true } })).map((u) => [u.id, u.abbreviation]));
  const kind: Kind = byQuantity ? 'number' : 'money';
  const table = pivot(branches, lines.map((r) => {
    const p = products.get(r.id);
    return { id: r.id, branchId: r.br, value: num(byQuantity ? r.quantity : r.amount), head: { name: p?.name ?? '', category: p?.category.name ?? '', unit: units.get(p?.unitId ?? '') ?? '', archived: !!p?.archivedAt, _productId: r.id } };
  }), kind);
  const rows = table.rows.sort((a, b) => num(a.total) - num(b.total) || String(a.name).localeCompare(String(b.name), 'tr'));
  const total = (key: 'shortage' | 'surplus' | 'amount' | 'counts' | 'uncosted') => [...perBranch.values()].reduce((a, r) => a + num(r[key]), 0);
  return {
    range,
    columns: [c('name', 'Ürün'), c('category', 'Kategori'), c('unit', 'Birim'), ...table.columns],
    rows: rows.slice(0, ctx.maxRows ?? MAX_ROWS),
    // Kilo ile adet toplanmaz: miktar görünümünde toplam satırı yoktur.
    totals: byQuantity ? null : table.totals,
    cards: [
      { key: 'net', label: 'Net sayım farkı', value: total('amount'), kind: 'money' },
      { key: 'shortage', label: 'Eksik', value: total('shortage'), kind: 'money' },
      { key: 'surplus', label: 'Fazla', value: total('surplus'), kind: 'money' },
      { key: 'counts', label: 'Onaylı sayım', value: total('counts'), kind: 'number' },
      ...(total('uncosted') ? [{ key: 'uncosted', label: 'Maliyeti bilinmeyen satır', value: total('uncosted'), kind: 'number' as const, hint: 'Miktarı görünür, tutarı 0 yazılır' }] : []),
    ],
    chart: byQuantity ? undefined : chartOf(branches, table.totals, 'Sayım farkı', 'money'),
    sections: [{
      title: 'Şubelere göre sayım farkı',
      columns: [c('branch', 'Şube'), c('counts', 'Onaylı sayım', 'number'), c('shortage', 'Eksik', 'money'), c('surplus', 'Fazla', 'money'), c('net', 'Fark', 'money')],
      rows: branches.map((b) => {
        const r = perBranch.get(b.id);
        return { branch: b.name, counts: num(r?.counts), shortage: num(r?.shortage), surplus: num(r?.surplus), net: num(r?.amount), _branchId: b.id };
      }),
    }],
    notes: [
      'Dönemde onaylanan sayımların farkı: sayılan ile beklenen miktarın farkı, onay anındaki birim maliyetle. Eksik eksi, fazla artı yazılır. Açık ve arşivli sayımlar girmez.',
      ...(byQuantity ? ['Miktarlar ürünün stok birimindedir; farklı birimler toplanmadığı için toplam satırı yoktur.'] : []),
      ...(rows.length > MAX_ROWS ? [TRUNCATED] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// KDV
// ---------------------------------------------------------------------------

export async function branchVat(ctx: SideCtx): Promise<NetworkResult> {
  const range = await ctx.range(366);
  const { rows: found, rates } = await ctx.vatByBranch(range);
  const branches = ctx.scope.branches.filter((b) => !b.archived || found.has(b.id));
  const cells = (pick: (fig: Row) => [string, number][]) =>
    branches.flatMap((b) => pick(found.get(b.id) ?? {}).map(([rate, value]) => ({ id: rate, head: { rate }, branchId: b.id, value })));
  const named = (list: [string, unknown][]) => list.map(([k, v]) => [k, num(v)] as [string, number]);
  // Kasa özetindeki "KDV dökümü" ile aynı satırlar; hiçbir şubede tutarı olmayan ek satır yazılmaz.
  const tax = pivot(branches, cells((f) => named([...rates.map((bp) => [`%${bp / 100}`, f[`tax_${bp}`]] as [string, unknown]), [RECEIPT_VAT, f.receiptTax], ['Fiş KDV farkı', f.taxDelta]])), 'money');
  const base = pivot(branches, cells((f) => named([
    ...rates.map((bp) => [`%${bp / 100}`, f[`base_${bp}`]] as [string, unknown]),
    [RECEIPT_VAT, f.receiptBase], ['Fiş KDV farkı', -num(f.taxDelta)], ['Kalemlere dağılmayan', f.unallocated], ['Oranı bilinmeyen', f.taxUnknown],
  ])), 'money');
  const filled = (rows: Row[]) => rows.filter((r) => String(r.rate).startsWith('%') || branches.some((b) => num(r[`b_${b.id}`]) !== 0));
  return {
    range,
    columns: [c('rate', 'KDV oranı'), ...tax.columns],
    rows: filled(tax.rows),
    totals: tax.totals,
    cards: [
      { key: 'tax', label: 'KDV toplamı', value: num(tax.totals.total), kind: 'money' },
      { key: 'base', label: 'Matrah', value: num(base.totals.total), kind: 'money' },
      { key: 'branches', label: 'Şube', value: branches.length, kind: 'number' },
    ],
    chart: chartOf(branches, tax.totals, 'KDV', 'money'),
    sections: [{ title: 'Matrah', columns: [c('rate', 'KDV oranı'), ...base.columns], rows: [...filled(base.rows), { rate: 'Toplam', ...base.totals }] }],
    notes: ['Satış KDV\'si, her şubenin kasa özetindeki KDV dökümüyle aynı hesaptır; iadeler düşülür. Yuvarlama şubede yapılır, toplam şubelerin toplamıdır.'],
  };
}

// ---------------------------------------------------------------------------
// Fatura
// ---------------------------------------------------------------------------

export async function branchInvoices(ctx: SideCtx): Promise<NetworkResult> {
  const covered = permitted(ctx, 'FINANCE_VIEW', 'FINANCE', 'Faturaları görme yetkiniz yok.');
  const range = ctx.settingsRange(366, covered);
  const sales = ctx.q.side === 'sales';
  const parts = [
    sql`f.branch_id = ANY(${covered.map((b) => b.id)}::uuid[])`, sql`f.deleted_at IS NULL`, sql`f.status = 'APPROVED'`, sql`f.kind = ${sales ? 'SALES' : 'PURCHASE'}::"LedgerInvoiceKind"`,
    sql`f.document_date BETWEEN ${range.fromDay}::date AND ${range.toDay}::date`,
  ];
  if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(sql`p.name`, ctx.q.q)} OR ${trMatch(sql`cb.name`, ctx.q.q)})`);
  const net = (col: Prisma.Sql) => sql`COALESCE(SUM(CASE WHEN f.is_return THEN -(${col}) ELSE ${col} END), 0)::float8`;
  const raw = await ctx.tx.$queryRaw<{ br: string; id: string; party: string | null; internal: boolean; invoices: number; returns: number; base: number; vat: number; total: number }[]>(sql`
    SELECT f.branch_id::text AS br, COALESCE(f.party_id, f.counter_branch_id)::text AS id, COALESCE(p.name, cb.name) AS party, f.party_type = 'BRANCH' AS internal,
      COUNT(*) FILTER (WHERE NOT f.is_return)::int AS invoices, COUNT(*) FILTER (WHERE f.is_return)::int AS returns,
      ${net(sql`f.grand_total - f.vat_total`)} AS base, ${net(sql`f.vat_total`)} AS vat, ${net(sql`f.grand_total`)} AS total
    FROM ledger_invoices f LEFT JOIN ledger_parties p ON p.id = f.party_id LEFT JOIN branches cb ON cb.id = f.counter_branch_id
    WHERE ${Prisma.join(parts, ' AND ')} GROUP BY 1, 2, 3, 4`);
  const branches = covered.filter((b) => !b.archived || raw.some((r) => r.br === b.id));
  const table = pivot(branches, raw.map((r) => ({ id: `${r.internal}|${r.id}`, branchId: r.br, value: num(r.total), head: { party: r.party ?? '', type: r.internal ? 'Şube' : 'Cari', _partyId: r.internal ? null : r.id } })), 'money');
  const rows = table.rows.sort((a, b) => num(b.total) - num(a.total) || String(a.party).localeCompare(String(b.party), 'tr'));
  const sum = (list: typeof raw, key: 'invoices' | 'returns' | 'base' | 'vat' | 'total') => list.reduce((a, r) => a + num(r[key]), 0);
  return {
    range,
    columns: [c('party', 'Cari'), c('type', 'Tür'), ...table.columns],
    rows: rows.slice(0, ctx.maxRows ?? MAX_ROWS),
    totals: table.totals,
    cards: [
      { key: 'total', label: sales ? 'Satış faturası' : 'Alış faturası', value: sum(raw, 'total'), kind: 'money', hint: 'KDV dahil, iadeler düşülmüş' },
      { key: 'vat', label: 'KDV', value: sum(raw, 'vat'), kind: 'money' },
      { key: 'invoices', label: 'Belge', value: sum(raw, 'invoices'), kind: 'number' },
      { key: 'returns', label: 'İade belgesi', value: sum(raw, 'returns'), kind: 'number' },
    ],
    chart: chartOf(branches, table.totals, 'Fatura', 'money'),
    sections: [{
      title: 'Şubelere göre fatura',
      columns: [c('branch', 'Şube'), c('invoices', 'Belge', 'number'), c('returns', 'İade belgesi', 'number'), c('base', 'KDV hariç', 'money'), c('vat', 'KDV', 'money'), c('total', 'KDV dahil', 'money')],
      rows: branches.map((b) => {
        const own = raw.filter((r) => r.br === b.id);
        return { branch: b.name, invoices: sum(own, 'invoices'), returns: sum(own, 'returns'), base: sum(own, 'base'), vat: sum(own, 'vat'), total: sum(own, 'total'), _branchId: b.id };
      }),
    }],
    notes: [
      `Ön muhasebedeki onaylı ${sales ? 'satış' : 'alış'} faturaları, belge tarihine göre; iade belgesi düşülür. Taslak ve silinen belge girmez.`,
      'Şubeler arası belgeler "Şube" türüyle ayrı satırdır; ağın dışarıya ödediği ya da dışarıdan aldığı tutar için "Cari" satırlarına bakın.',
      ...(rows.length > MAX_ROWS ? [TRUNCATED] : []),
    ],
  };
}
