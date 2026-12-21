/**
 * Dönem okuyan rapor soruları: kategori, yoğun saat, personel satışı, iptal ve
 * zayi, şube değişimi, gelir-gider, tahmini kâr ve molalar.
 *
 * Rakamlar paneldeki raporların servislerinden gelir; burada ayrı formül
 * yoktur. Aynı dönem ve şubelerle açılan rapor aynı rakamı gösterir. Erişim
 * nesnesi asistan sınırıyla daraltılmış gelir (`AiToolsService.run`).
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { addDays, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { FinanceReportsService } from '../finance/finance-reports.service';
import { dbDate } from '../finance/finance-common';
import type { DepthQueryDto } from '../sales/dto';
import { SalesDepthService } from '../sales/sales-depth.service';
import { NO_STAFF, SalesReportsService } from '../sales/sales-reports.service';
import { BreaksService } from '../workforce/breaks.service';
import { dayIn } from '../workforce/dates';
import { hoursText } from '../workforce/shift-issues';
import { money, windows } from './business-day';
import { normalizeTr } from './catalog';
import { DayRange, Period, parsePeriod, rangeText, resolvePeriod, spanDays } from './period';
import { reportPeriodOf } from './report-questions';
import type { ToolInput, ToolResult, ToolSource } from './tools';

/** Aracın dayandığı izin; panel raporuyla aynı. */
export const REPORT_PERMISSION: Record<string, 'SALES_VIEW' | 'FINANCE_VIEW' | 'ATTENDANCE_VIEW'> = {
  sales_by_category: 'SALES_VIEW',
  busiest_hours: 'SALES_VIEW',
  cancellations: 'SALES_VIEW',
  branch_change: 'SALES_VIEW',
  staff_sales: 'SALES_VIEW',
  staff_breaks: 'ATTENDANCE_VIEW',
  income_expense: 'FINANCE_VIEW',
  net_profit: 'FINANCE_VIEW',
};

type Answer = Omit<ToolResult, 'tool'>;
type Cell = string | number;
interface Branch {
  id: string;
  name: string;
  businessId: string;
  business: string;
  currency: string;
  tz: string;
  active: boolean;
}
/** Tek para birimli rapor kapsamı: bütün şubeler, tek şube ya da tek işletme. */
interface Scope {
  q: { branchId?: string; businessId?: string };
  /** Birden çok para birimi varken işletme adı; yoksa boş. */
  name: string;
  currency: string;
}
interface Ctx {
  access: Access;
  period: Period;
  branches: Branch[];
  branch?: Branch;
  /** "Bu ay (1 Aralık 2026 – 21 Aralık 2026)". */
  when: string;
}
/** Bir kapsamın yanıtı; para birimi başına bir tane üretilir. */
interface Part {
  text: string;
  rows: Cell[][];
  data: Record<string, unknown>;
}

const ROWS = 15;
/** Silinen ürün raporunun kabul ettiği en uzun dönem. */
const REMOVED_DAYS = 90;
const BREAK_DAYS = 62;
const BREAK_ROWS = 2000;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const nf = (v: number) => v.toLocaleString('tr-TR');
const pctText = (v: number) => `%${nf(v)}`;
const signedPct = (v: number) => `${v > 0 ? '+' : ''}${nf(v)}%`;
const deny = (text: string): Answer => ({ text, sources: [], denied: true });

@Injectable()
export class AiReportAnswers {
  constructor(
    private readonly db: PrismaService,
    private readonly depth: SalesDepthService,
    private readonly sales: SalesReportsService,
    private readonly finance: FinanceReportsService,
    private readonly breaks: BreaksService,
  ) {}

  async answer(key: string, access: Access, now: Date, input: ToolInput): Promise<Answer> {
    const text = normalizeTr(input.period ?? input.text ?? '');
    const spec = reportPeriodOf(key, text);
    if (!spec || (input.period !== undefined && !parsePeriod(text)?.spec)) {
      return deny('Bu dönemi okuyamadım, başka bir dönemin rakamını da vermeyeyim. Örneğin "geçen ay", "son 7 gün" ya da "Mart 2026" yazabilirsiniz.');
    }
    const perm = REPORT_PERMISSION[key];
    const { branches, workday } = await this.db.run(access, (tx) => this.branches(tx, access, perm, now));
    if (!branches.length) return deny('Bu bilgiyi görebildiğiniz şube yok.');
    // Mola ve giriş-çıkış ekranı takvim gününe, satış ve finans raporları iş gününe bakar.
    const today = key === 'staff_breaks' ? dayIn(now, branches[0].tz) : workday;
    const period = resolvePeriod(spec, today);
    if (!period) return deny('Bu dönem henüz başlamadı; gösterilecek kayıt yok.');
    const named = branchIn(text, branches);
    if (typeof named === 'string') return deny(named);
    const ctx: Ctx = { access, period, branches, branch: named, when: `${named ? `${named.name} · ` : ''}${period.label} (${rangeText(period)})` };
    switch (key) {
      case 'sales_by_category':
        return this.byCategory(ctx);
      case 'busiest_hours':
        return this.busiestHours(ctx);
      case 'cancellations':
        return this.cancellations(ctx);
      case 'branch_change':
        return this.branchChange(ctx);
      case 'staff_sales':
        return this.staffSales(ctx);
      case 'staff_breaks':
        return this.staffBreaks(ctx);
      case 'income_expense':
        return this.incomeExpense(ctx);
      default:
        return this.netProfit(ctx);
    }
  }

  /** İznin kapsadığı şubeler (raporlar gibi arşivdekiler dahil) ve en ileri iş günü. */
  private async branches(tx: Tx, access: Access, perm: string, now: Date) {
    const where = access.branchWhere(perm);
    const rows = where
      ? await tx.branch.findMany({ where, include: { business: { select: { name: true, currency: true, timezone: true, archivedAt: true } } }, orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }] })
      : [];
    const branches: Branch[] = rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, business: b.business.name, currency: b.business.currency, tz: b.timezone ?? b.business.timezone, active: !b.archivedAt && !b.business.archivedAt }));
    const live = branches.some((b) => b.active) ? branches.filter((b) => b.active) : branches;
    const days = live.length ? await tx.$queryRaw<{ day: string }[]>(Prisma.sql`${windows(live.map((b) => b.id), now)} SELECT MAX(workday)::text AS day FROM days`) : [];
    return { branches, workday: days[0]?.day ?? '' };
  }

  /**
   * Para birimleri toplanmaz: tek birim varsa tek rapor, yoksa işletme başına
   * rapor. Bir işletmenin satışlarında iki birim varsa o işletme atlanır ve
   * söylenir. `idle`: satışı olmayan işletmeler de sayılır (gider, stok).
   */
  private async scopes(ctx: Ctx, range: DayRange, idle: boolean): Promise<{ scopes: Scope[]; note: string }> {
    const branches = ctx.branch ? [ctx.branch] : ctx.branches;
    const used = await this.db.run(ctx.access, (tx) => tx.$queryRaw<{ id: string; currency: string }[]>(Prisma.sql`
      SELECT DISTINCT business_id::text AS id, currency FROM sales
      WHERE branch_id = ANY(${branches.map((b) => b.id)}::uuid[]) AND business_date BETWEEN ${range.from}::date AND ${range.to}::date`));
    const byBusiness = new Map<string, { name: string; currencies: Set<string> }>();
    for (const b of branches) {
      const own = used.filter((u) => u.id === b.businessId).map((u) => u.currency);
      if (own.length || (idle && b.active)) byBusiness.set(b.businessId, { name: b.business, currencies: new Set(idle ? [...own, b.currency] : own) });
    }
    const all = [...new Set([...byBusiness.values()].flatMap((b) => [...b.currencies]))];
    if (all.length <= 1) return { scopes: [{ q: ctx.branch ? { branchId: ctx.branch.id } : {}, name: '', currency: all[0] ?? branches[0].currency }], note: '' };
    const mixed = [...byBusiness.values()].filter((b) => b.currencies.size > 1).map((b) => b.name);
    return {
      scopes: [...byBusiness].filter(([, b]) => b.currencies.size === 1).map(([businessId, b]) => ({ q: { businessId }, name: b.name, currency: [...b.currencies][0] })),
      note: ` Farklı para birimleri toplanmadı.${mixed.length ? ` ${mixed.join(', ')} işletmesinde birden fazla para birimi olduğu için rakam verilmedi.` : ''}`,
    };
  }

  /** Raporu her kapsam için çalıştırır, metin ve tabloları birleştirir. */
  private async collect(ctx: Ctx, columns: string[], sources: ToolSource[], opts: { idle?: boolean; range?: DayRange; note?: string }, run: (s: Scope, fmt: (minor: number) => string) => Promise<Part>): Promise<Answer> {
    const { scopes, note } = await this.scopes(ctx, opts.range ?? ctx.period, !!opts.idle);
    const parts: { scope: Scope; part: Part }[] = [];
    for (const scope of scopes) parts.push({ scope, part: await run(scope, (minor) => money(minor, scope.currency)) });
    const many = !!note;
    const rows = parts.flatMap(({ scope, part }) => part.rows.slice(0, ROWS).map((r) => (many ? [scope.name, ...r] : r)));
    const cut = parts.some(({ part }) => part.rows.length > ROWS);
    return {
      text: `${ctx.when}: ${parts.map(({ scope, part }) => (scope.name ? `${scope.name}: ` : '') + part.text).join(' ')}${note}${opts.note ? ` ${opts.note}` : ''}${cut ? ` Tabloda ilk ${ROWS} satır gösteriliyor.` : ''}`.trim(),
      table: rows.length ? { columns: many ? ['İşletme', ...columns] : columns, rows } : undefined,
      sources,
      data: { from: ctx.period.from, to: ctx.period.to, unit: 'minor', results: parts.map(({ scope, part }) => ({ ...(scope.name ? { business: scope.name } : {}), currency: scope.currency, ...part.data })) },
    };
  }

  private report(ctx: Ctx, slug: string, q: Partial<DepthQueryDto>, range: DayRange = ctx.period) {
    return this.depth.run(ctx.access, slug, { from: range.from, to: range.to, ...q } as DepthQueryDto);
  }

  /** Aynı süzgeçlerle açılan satış raporu. */
  private link(ctx: Ctx, label: string, slug: string, params: Record<string, string> = {}, range: DayRange = ctx.period): ToolSource {
    const branch = ctx.branch ?? (ctx.branches.length === 1 ? ctx.branches[0] : undefined);
    return { label, path: `/panel/satis-raporlari/${slug}?${new URLSearchParams({ ...params, from: range.from, to: range.to, ...(branch ? { branchId: branch.id } : {}) })}` };
  }

  // ---- Satış ----

  private byCategory(ctx: Ctx) {
    const params = { groupBy: 'category' };
    return this.collect(ctx, ['Kategori', 'Adet', 'Satış tutarı', 'Pay'], [this.link(ctx, 'Satış sayıları · Kategori', 'sell-counts', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'sell-counts', { ...params, ...s.q });
      const receipts = num(r.sections?.[0]?.rows.at(-1)?.value);
      const revenue = num(r.totals?.revenue);
      const data = { revenue, receiptTotal: receipts, categories: r.rows.map((x) => ({ category: String(x.label || 'Kategorisiz'), quantity: num(x.quantity), revenue: num(x.revenue), sharePct: num(x.share) })) };
      if (!r.rows.length) return { text: receipts ? `Fiş toplamı ${fmt(receipts)}, ama fişlerde ürün bilgisi yok; kategori dağılımı çıkarılamıyor.` : 'kayıtlı ürün satışı yok.', rows: [], data };
      const top = data.categories[0];
      return {
        text: `Ürün satış tutarı ${fmt(revenue)}. En yüksek kategori ${top.category}: ${fmt(top.revenue)} (${pctText(top.sharePct)}).` +
          (receipts !== revenue ? ` Fiş toplamı ${fmt(receipts)}; fark servis ücreti, fiş indirimi ve ciro dışı satırlardan gelir.` : ''),
        rows: data.categories.map((c) => [c.category, c.quantity, fmt(c.revenue), pctText(c.sharePct)]),
        data,
      };
    });
  }

  /** Fiş sayısıdır; para toplanmadığı için para birimi ayrımı gerekmez. */
  private async busiestHours(ctx: Ctx): Promise<Answer> {
    const params = { bucket: 'hour', dim: 'total', measure: 'receipts' } as const;
    const r = await this.report(ctx, 'matrix', { ...params, ...(ctx.branch ? { branchId: ctx.branch.id } : {}) });
    const row = r.rows[0] ?? {};
    const total = num(row.total);
    const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))
      .map((h) => ({ hour: `${h}:00`, receipts: num(row[`b_${h}`]), sharePct: num(row[`share_b_${h}`]) }))
      .filter((h) => h.receipts > 0)
      .sort((a, b) => b.receipts - a.receipts || a.hour.localeCompare(b.hour));
    const sources = [this.link(ctx, 'Zaman kırılımı · Saat', 'matrix', params)];
    const data = { from: ctx.period.from, to: ctx.period.to, receipts: total, hours };
    if (!hours.length) return { text: `${ctx.when}: kapanan satış fişi yok.`, sources, data };
    const best = hours.filter((h) => h.receipts === hours[0].receipts);
    return {
      text: `${ctx.when}: En yoğun saat ${best.map((h) => h.hour).join(' ve ')}, ${best.length > 1 ? 'her birinde ' : ''}${nf(best[0].receipts)} fiş (${pctText(best[0].sharePct)}). Toplam ${nf(total)} fiş. Yoğunluk kapanan satış fişi sayısına göredir.`,
      table: { columns: ['Saat', 'Fiş', 'Pay'], rows: hours.slice(0, ROWS).map((h) => [h.hour, h.receipts, pctText(h.sharePct)]) },
      sources,
      data,
    };
  }

  /** Adlar yalnız tabloda: metin konuşma geçmişiyle modele gidebilir. */
  private staffSales(ctx: Ctx) {
    const params = { groupBy: 'product', measure: 'revenue' } as const;
    return this.collect(ctx, ['Kişi', 'Satış tutarı', 'Pay'], [this.link(ctx, 'Garson satışları', 'staff-matrix', params)], {}, async (s, fmt) => {
      const r = await this.report(ctx, 'staff-matrix', { ...params, ...s.q });
      const total = num(r.totals?.total);
      const named = r.rows.filter((x) => x.staff !== NO_STAFF);
      const unknown = num(r.rows.find((x) => x.staff === NO_STAFF)?.total);
      const data = { total, people: named.length, withoutStaff: unknown };
      if (!r.rows.length) return { text: 'kayıtlı ürün satışı yok.', rows: [], data };
      if (!named.length) return { text: `Satışlarda garson bilgisi yok (${fmt(unknown)}); kişi dağılımı çıkarılamıyor.`, rows: [], data };
      return {
        text: `${named.length} kişinin ürün satış tutarı ${fmt(total - unknown)}; en yüksek ${fmt(num(named[0].total))}. Kişiler tabloda yüksekten düşüğe sıralı.` +
          (unknown ? ` ${fmt(unknown)} tutarındaki satışta garson bilgisi yok.` : '') + ' Aynı adlı kişiler birlikte sayılır.',
        rows: named.map((x) => [String(x.staff), fmt(num(x.total)), total ? pctText(Math.round((num(x.total) / total) * 1000) / 10) : '—']),
        data,
      };
    });
  }

  private cancellations(ctx: Ctx) {
    const { access, period } = ctx;
    const listable = spanDays(period) <= REMOVED_DAYS;
    const stock = access.scopeOf('STOCK_VIEW');
    const sources = [
      ...(listable ? [this.link(ctx, 'Silinen ürünler', 'removed', { groupBy: 'product' }), this.link(ctx, 'Silinen ürünler · Zayi', 'removed', { groupBy: 'product', line: 'waste' })] : []),
      this.link(ctx, 'İptal fişlerin dökümü', 'items', { state: 'cancelled' }),
      ...(stock ? [{ label: 'Stok zayi', path: '/panel/stok/zayi' }] : []),
    ];
    const note = (stock ? 'Fişten silinenler satış fiyatıyla, stok zayisi maliyetle hesaplanır; ikisi toplanmaz.' : 'Stokta girilen zayi, stok yetkisi ya da modülü olmadığı için eklenmedi.') +
      (listable ? '' : ` Silinen ürün raporu en fazla ${REMOVED_DAYS} günlük dönem okur; silinenler ve zayisi için daha kısa bir dönem sorun.`);
    return this.collect(ctx, ['Kalem', 'Adet', 'Tutar'], sources, { idle: true, note }, async (s, fmt) => {
      const { totals: t } = await this.sales.summary(access, { from: period.from, to: period.to, ...s.q });
      const rows: Cell[][] = [['İptal edilen fişler', t.cancelledCount, fmt(t.cancelledTotal)], ['İadeler', t.returnCount, fmt(t.returns)]];
      const data: Record<string, unknown> = { cancelledCount: t.cancelledCount, cancelledTotal: t.cancelledTotal, returnCount: t.returnCount, returns: t.returns };
      const text = [`${nf(t.cancelledCount)} fiş iptal edildi (${fmt(t.cancelledTotal)}).`];
      if (!t.receipts && !t.returnCount && !t.cancelledCount) text.splice(0, 1, 'Kapanan ya da iptal edilen fiş kaydı yok.');
      if (listable) {
        const [removed, waste] = [await this.report(ctx, 'removed', { groupBy: 'product', ...s.q }), await this.report(ctx, 'removed', { groupBy: 'product', line: 'waste', ...s.q })];
        const [r, w] = [removed.totals ?? {}, waste.totals ?? {}];
        rows.push(['Fişten silinen ürünler (zayi dahil)', num(r.quantity), fmt(num(r.total))], ['Bunların zayi olanı', num(w.quantity), fmt(num(w.total))]);
        Object.assign(data, { removedQuantity: num(r.quantity), removedTotal: num(r.total), wasteQuantity: num(w.quantity), wasteTotal: num(w.total) });
        const top = (x: typeof removed) => (x.rows[0] ? ` En yüksek tutar: ${String(x.rows[0].label)}.` : '');
        text.push(
          num(r.count) ? `Fişlerden ${nf(num(r.quantity))} adet ürün silindi (${fmt(num(r.total))}).${top(removed)}` : 'Fişten silinen ürün kaydı yok.',
          num(w.count) ? `Silinenlerin ${nf(num(w.quantity))} adedi zayi (${fmt(num(w.total))}).${top(waste)}` : 'Fişten zayi olarak silinen ürün kaydı yok.',
        );
      }
      if (stock) {
        const z = await this.stockWaste(ctx, s);
        rows.push(['Stokta girilen zayi (maliyet)', z.count, z.count > z.unpriced ? fmt(z.cost) : '—']);
        Object.assign(data, { stockWasteCount: z.count, stockWasteCost: z.cost, stockWasteUnpriced: z.unpriced });
        text.push(z.count ? `Stokta ${nf(z.count)} zayi kaydı var${z.count > z.unpriced ? `, maliyeti ${fmt(z.cost)}` : ''}.${z.unpriced ? ` ${nf(z.unpriced)} kaydın maliyeti bilinmiyor.` : ''}` : 'Stokta zayi kaydı yok.');
      }
      const none = !t.receipts && !t.returnCount && !t.cancelledCount && !data.removedQuantity && !data.stockWasteCount;
      return { text: text.join(' '), rows: none ? [] : rows, data };
    });
  }

  /** Stok zayi listesinin toplamı. Liste servisi eksik nedenleri yazdığı için burada yalnız okunur. */
  private stockWaste(ctx: Ctx, s: Scope) {
    return this.db.run(ctx.access, async (tx) => {
      const branches = await tx.branch.findMany({ where: { AND: [ctx.access.branchWhere('STOCK_VIEW')!, s.q.branchId ? { id: s.q.branchId } : {}, s.q.businessId ? { businessId: s.q.businessId } : {}] }, select: { id: true } });
      const where = { branchId: { in: branches.map((b) => b.id) }, status: 'ACTIVE' as const, wasteDate: { gte: dbDate(ctx.period.from), lte: dbDate(ctx.period.to) } };
      const sum = await tx.stockWaste.aggregate({ where, _sum: { costAmount: true }, _count: { _all: true, costAmount: true } });
      return { count: sum._count._all, cost: sum._sum.costAmount ?? 0, unpriced: sum._count._all - sum._count.costAmount };
    });
  }

  private branchChange(ctx: Ctx) {
    const { previous, running } = ctx.period;
    const sources = [this.link(ctx, 'Şube ciroları', 'branches'), this.link(ctx, 'Şube ciroları · Önceki dönem', 'branches', {}, previous)];
    const note = running ? 'Bugün henüz bitmediği için fark gün sonunda değişebilir.' : undefined;
    return this.collect(ctx, ['Şube', 'Net ciro', 'Önceki dönem', 'Değişim'], sources, { range: { from: previous.from, to: ctx.period.to }, note }, async (s, fmt) => {
      const [now, before] = [await this.report(ctx, 'branches', s.q), await this.report(ctx, 'branches', s.q, previous)];
      const idOf = (r: Record<string, unknown>) => (r._link as { params: { branchId: string } }).params.branchId;
      const rows = new Map<string, { branch: string; net: number; previousNet: number; receipts: number; previousReceipts: number }>();
      for (const r of now.rows) rows.set(idOf(r), { branch: `${r.business} · ${r.branch}`, net: num(r.net), previousNet: 0, receipts: num(r.receipts), previousReceipts: 0 });
      for (const r of before.rows) {
        const cur = rows.get(idOf(r)) ?? { branch: `${r.business} · ${r.branch}`, net: 0, previousNet: 0, receipts: 0, previousReceipts: 0 };
        rows.set(idOf(r), { ...cur, previousNet: num(r.net), previousReceipts: num(r.receipts) });
      }
      const list = [...rows.values()].map((r) => ({ ...r, changePct: change(r.net, r.previousNet) }));
      const net = list.reduce((a, r) => a + r.net, 0);
      const previousNet = list.reduce((a, r) => a + r.previousNet, 0);
      const data = { net, previousNet, changePct: change(net, previousNet), previousFrom: previous.from, previousTo: previous.to, branches: list };
      const hasSales = list.some((r) => r.receipts || r.net);
      const compared = list.some((r) => r.previousReceipts || r.previousNet);
      const span = `önceki dönemde (${rangeText(previous)})`;
      if (!hasSales && !compared) return { text: `bu dönemde de ${span} de kayıtlı satış yok; karşılaştırma yapılamıyor.`, rows: [], data };
      return {
        text: `${hasSales ? `Net ciro ${fmt(net)}` : 'Kayıtlı satış yok'}; ${span} ${compared ? `${fmt(previousNet)}${data.changePct === null ? '' : ` (${signedPct(data.changePct)})`}` : 'kayıtlı satış yok, değişim hesaplanamıyor'}.`,
        rows: list.map((r) => [r.branch, r.receipts || r.net ? fmt(r.net) : 'Satış yok', r.previousReceipts || r.previousNet ? fmt(r.previousNet) : 'Satış yok', r.changePct === null ? '—' : signedPct(r.changePct)]),
        data,
      };
    });
  }

  // ---- Finans ----

  private financeSource(ctx: Ctx, tab: string): ToolSource {
    return { label: `Finans raporları · ${tab}`, path: `/panel/finans/raporlar${ctx.branch ? `?sube=${ctx.branch.id}` : ''}` };
  }

  private incomeExpense(ctx: Ctx) {
    return this.collect(ctx, ['Ay', 'Ciro', 'Gider', 'Fark'], [this.financeSource(ctx, 'Gider grafiği')], { idle: true, note: ctx.period.running ? 'İçinde bulunulan ay henüz bitmedi.' : undefined }, async (s, fmt) => {
      const r = await this.finance.expenseChart(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const income = r.buckets.some((b) => b.revenue !== null);
      const spent = r.total.amount !== 0;
      const months = r.buckets.map((b) => ({ month: b.label, revenue: b.revenue, expenses: b.total, difference: b.revenue === null ? null : b.revenue - b.total }));
      const data = { revenue: income ? r.total.revenue : null, expenses: r.total.amount, difference: income ? r.total.revenue - r.total.amount : null, months };
      if (!income && !spent) return { text: 'girilmiş ciro ya da gider yok.', rows: [], data };
      return {
        text: income && spent
          ? `Ciro ${fmt(r.total.revenue)}, gider ${fmt(r.total.amount)}, fark ${fmt(r.total.revenue - r.total.amount)}. Fark net kâr değildir; personel maliyeti ve ödenmemiş sabit maliyetler içinde yoktur.`
          : income
            ? `Ciro ${fmt(r.total.revenue)}. Bu dönemde girilmiş gider yok; ciro kâr gibi okunmamalı.`
            : `Gider ${fmt(r.total.amount)}. Bu dönemde kayıtlı ciro yok; fark hesaplanamıyor.`,
        rows: months.map((m) => [m.month, m.revenue === null ? 'Kayıt yok' : fmt(m.revenue), m.expenses ? fmt(m.expenses) : 'Kayıt yok', m.revenue === null || !m.expenses ? '—' : fmt(m.revenue - m.expenses)]),
        data,
      };
    });
  }

  private netProfit(ctx: Ctx) {
    return this.collect(ctx, ['Kalem', 'Tutar'], [this.financeSource(ctx, 'Tahmini kâr')], { idle: true, note: 'Bu işletme içi bir tahmindir; vergi, amortisman ve stok hareketi içermez.' }, async (s, fmt) => {
      const r = await this.finance.profit(ctx.access, { from: ctx.period.from, to: ctx.period.to, groupBy: 'month', ...s.q });
      const t = r.total;
      const spent = t.expenses !== 0 || t.fixedCosts !== 0;
      const staffOk = r.staffCostStatus === 'OK';
      // Panel gibi: personel maliyeti eksikse oran verilmez.
      const margin = staffOk ? t.marginPct : null;
      const data = { ...t, marginPct: margin, staffCostStatus: r.staffCostStatus, staffWithoutRate: r.staffMissingRates, pendingFixedCosts: r.pendingFixedCosts };
      if (!t.revenue && !spent && !t.staffCost && !t.otherPayments && !t.otherCollections) return { text: 'girilmiş ciro ya da gider yok; kâr hesaplanamıyor.', rows: [], data };
      const missing = [
        t.revenue ? '' : 'Kayıtlı ciro yok; kâr marjı hesaplanamıyor.',
        spent ? '' : 'Bu dönemde girilmiş gider ya da sabit maliyet yok; bu yüzden kâr güvenilir değil.',
        r.staffCostStatus === 'NO_PERMISSION' ? 'Personel maliyetini görme yetkiniz olmadığı için hesaba katılmadı; gerçek kâr daha düşük olabilir.' : '',
        r.staffCostStatus === 'PARTIAL' ? 'Personel maliyeti yalnızca görebildiğiniz şubeleri kapsıyor; gerçek kâr daha düşük olabilir.' : '',
        r.staffCostStatus === 'UNAVAILABLE' ? 'Personel maliyeti hesaplanamadı; hesaba katılmadı.' : '',
        staffOk && r.staffMissingRates ? `${nf(r.staffMissingRates)} kişinin ücreti girilmediği için personel maliyeti eksik.` : '',
        staffOk && !t.staffCost && !r.staffMissingRates ? 'Personel maliyeti kaydı yok; giriş-çıkış ve ücretler girilmediyse gerçek kâr daha düşüktür.' : '',
        r.pendingFixedCosts ? `Sabit maliyetlerin ${fmt(r.pendingFixedCosts)} tutarı henüz ödenmedi.` : '',
      ].filter(Boolean);
      return {
        text: [`Tahmini net kâr ${fmt(t.profit)}${margin === null ? '' : `, kâr marjı ${pctText(margin)}`}.${t.revenue ? ` Ciro ${fmt(t.revenue)}.` : ''}`, ...missing].join(' '),
        rows: [
          ['Ciro', t.revenue ? fmt(t.revenue) : 'Kayıt yok'],
          ['Giderler', t.expenses ? fmt(t.expenses) : 'Kayıt yok'],
          ['Sabit maliyetler', t.fixedCosts ? fmt(t.fixedCosts) : 'Kayıt yok'],
          ['Personel maliyeti', t.staffCost === null ? 'Hesaba katılmadı' : t.staffCost ? fmt(t.staffCost) : 'Kayıt yok'],
          ['Diğer ödemeler', fmt(t.otherPayments)],
          ['Diğer tahsilatlar', fmt(t.otherCollections)],
          ['Tahmini net kâr', fmt(t.profit)],
          ['Kâr marjı', margin === null ? '—' : pctText(margin)],
        ],
        data,
      };
    });
  }

  // ---- Personel ----

  /** Adlar yalnız tabloda: metin konuşma geçmişiyle modele gidebilir. */
  private async staffBreaks(ctx: Ctx): Promise<Answer> {
    const { access, period, branches } = ctx;
    if (spanDays(period) > BREAK_DAYS) return deny(`Mola raporu en fazla ${BREAK_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.`);
    const tz = (ctx.branch ?? branches[0]).tz;
    // Şubeler açıkça verilir: asistanın kapalı olduğu şube, hesap kapsamında da dışarıda kalır.
    const r = await this.breaks.list(
      access,
      { from: zonedInstant(period.from, 0, tz).toISOString(), to: zonedInstant(addDays(period.to, 1), 0, tz).toISOString() },
      { branchIds: ctx.branch ? [ctx.branch.id] : branches.map((b) => b.id) },
    );
    const sources = [{ label: 'Giriş-çıkış · Molalar', path: '/panel/giris-cikis' }];
    const people = [...r.people].sort((a, b) => b.minutes - a.minutes || a.personName.localeCompare(b.personName, 'tr'));
    const sum = (f: (p: (typeof people)[number]) => number) => people.reduce((a, p) => a + f(p), 0);
    const [count, minutes, unpaid, long, open] = [sum((p) => p.count), sum((p) => p.minutes), sum((p) => p.unpaidMinutes), sum((p) => p.longCount), people.filter((p) => p.onBreak).length];
    const data = { from: period.from, to: period.to, people: people.length, count, minutes, unpaidMinutes: unpaid, longCount: long, onBreak: open };
    if (!count) return { text: `${ctx.when}: mola kaydı yok. Molasını sisteme girmeyenler burada görünmez.`, sources, data };
    return {
      text: `${ctx.when}: ${people.length} kişi ${nf(count)} mola yaptı, toplam ${hoursText(minutes)} (ücretsiz ${hoursText(unpaid)}). Mola başına ortalama ${hoursText(Math.round(minutes / count))}.` +
        (long ? ` ${nf(long)} mola süresini aştı.` : '') + (open ? ` ${open} kişinin molası açık; süresi işlemeye devam ediyor.` : '') +
        (r.rows.length >= BREAK_ROWS ? ` Yalnız son ${nf(BREAK_ROWS)} mola sayıldı; daha kısa bir dönem sorun.` : '') + (people.length > ROWS ? ` Tabloda ilk ${ROWS} kişi gösteriliyor.` : ''),
      table: { columns: ['Kişi', 'Mola', 'Toplam süre', 'Ortalama', 'Süresi aşan'], rows: people.slice(0, ROWS).map((p) => [p.personName, p.count, hoursText(p.minutes), hoursText(Math.round(p.minutes / p.count)), p.longCount]) },
      sources,
      data,
    };
  }
}

/** Raporlardaki değişim: bir ondalık; önceki dönem sıfırsa boş. */
const change = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

/** "Kadıköy şubesinde" gibi yazılan şube. Tanınmayan ya da birden çok şube metin olarak döner. */
function branchIn(text: string, branches: Branch[]): Branch | string | undefined {
  const names = branches
    .map((b) => ({ b, name: normalizeTr(b.name).replace(/ sube(?:si)?$/, '') }))
    .filter((x) => x.name.length > 2 && x.name !== 'sube')
    .sort((a, b) => b.name.length - a.name.length);
  const found: Branch[] = [];
  let rest = text;
  for (const name of new Set(names.map((x) => x.name))) {
    const re = new RegExp(`\\b${name}\\w{0,5}\\b`);
    if (!re.test(rest)) continue;
    rest = rest.replace(re, ' ; ');
    found.push(...names.filter((x) => x.name === name).map((x) => x.b));
  }
  if (found.length > 1) return 'Birden fazla şube bu ada uyuyor. Tek bir şubenin adını yazın ya da bütün şubeler için sorun.';
  if (found.length) return found[0];
  const word = /\b(\w+) sube(?:si|sinde|sinin|sindeki)\b/.exec(rest)?.[1];
  return word && !/^(?:her|hangi|bir|bu|diger|iki|en|tek)$/.test(word) ? 'Yazdığınız şubeyi görebildiğiniz şubeler arasında bulamadım.' : undefined;
}
