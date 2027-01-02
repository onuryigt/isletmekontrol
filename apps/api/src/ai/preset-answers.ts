/**
 * Hazır soruların yanıtları: şubeler, ürünler, gelir ve gider, personel,
 * operasyon, veri alanları ve menü önerisi.
 *
 * Rakamlar panel raporlarının servislerinden gelir, burada ikinci bir formül
 * yoktur. Dönem, şube ve izin `AiReportAnswers.answer` içinde çözülür; buraya
 * asistan sınırıyla daraltılmış kapsam gelir.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import type { DepthQueryDto } from '../sales/dto';
import { EXPORT_ROWS, type ReportResult } from '../sales/sales-depth.service';
import { NO_STAFF } from '../sales/sales-reports.service';
import { currentLanguage } from '../i18n/language';
import { groupName } from '../sales/report-screen';
import { normalizeTr } from './catalog';
import { change, nf, num, pctText, signedPct } from './answer-format';
import { DayRange, rangeText, spanDays } from './period';
import { money } from './business-day';
import { answerLocale, hoursText, inline, say } from './say';
import type { TransactionQueryDto } from '../loyalty/loyalty.dto';
import type { FinanceReportsService } from '../finance/finance-reports.service';
import { profitWhyRange } from '../finance/profit-why';
import type { WhyChange, RevenueWhyService } from '../sales/revenue-why.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import { activeMembers, appProducts, dailyFigures, paymentSummary, sumFigures } from '../mobile-app/mobile-reports';
import type { LaborReportService } from '../payroll/labor-report.service';
import { hourlyCost } from '../payroll/labor-why';
import type { PurchasingInsightsService } from '../purchasing/purchasing-insights.service';
import type { StockLevelsService } from '../stock/stock-levels.service';
import { MAX_REPORT_DAYS } from '../reports/period';
import type { WorkingHoursService } from '../workforce/working-hours.service';
import type { Answer, Cell, CollectOpts, Ctx, Part, Scope } from './report-answers';
import type { ToolSource } from './tools';

export type ReportPermission = 'LOYALTY_MANAGE' | 'POS_REPORTS_VIEW' | 'REPORT_VIEW' | 'SALES_VIEW' | 'FINANCE_VIEW' | 'ATTENDANCE_VIEW' | 'PAYROLL_VIEW' | 'PERSONNEL_VIEW' | 'STOCK_VIEW';

/** Aracın dayandığı izin; panel raporuyla aynı. */
export const PRESET_PERMISSION: Record<string, ReportPermission> = {
  revenue_why: 'SALES_VIEW',
  profit_why: 'FINANCE_VIEW',
  branch_profit: 'FINANCE_VIEW',
  break_even: 'FINANCE_VIEW',
  branch_top_products: 'SALES_VIEW',
  branch_basket: 'SALES_VIEW',
  branch_no_sales: 'SALES_VIEW',
  branch_list: 'SALES_VIEW',
  menu_suggestions: 'SALES_VIEW',
  option_sales: 'SALES_VIEW',
  delivery_sales: 'SALES_VIEW',
  table_history: 'SALES_VIEW',
  customer_transactions: 'LOYALTY_MANAGE',
  weekly_deviations: 'SALES_VIEW',
  staff_products: 'SALES_VIEW',
  staff_hours: 'REPORT_VIEW',
  labor_cost: 'PAYROLL_VIEW',
  stock_value: 'STOCK_VIEW',
  purchase_savings: 'STOCK_VIEW',
  discounts: 'SALES_VIEW',
  cash_out: 'POS_REPORTS_VIEW',
  daily_sales: 'SALES_VIEW',
  top_products: 'SALES_VIEW',
  app_usage: 'LOYALTY_MANAGE',
  app_payments: 'LOYALTY_MANAGE',
  app_products: 'LOYALTY_MANAGE',
  staff_demographics: 'PERSONNEL_VIEW',
  staff_purchases: 'STOCK_VIEW',
};

/** `AiReportAnswers` içindeki ortak parçalar. */
export interface PresetKit {
  collect: (columns: string[], sources: ToolSource[], opts: CollectOpts, run: (s: Scope, fmt: (minor: number) => string) => Promise<Part>) => Promise<Answer>;
  report: (slug: string, q: Partial<DepthQueryDto>, range?: DayRange) => Promise<ReportResult>;
  link: (label: string, slug: string, params?: Record<string, string>, range?: DayRange) => ToolSource;
  read: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Ciro farkının nedenleri; panelin "Ciro neden değişti?" penceresiyle aynı hesap. */
  why: (s: Scope) => ReturnType<RevenueWhyService['why']>;
  /** Kâr farkının nedenleri; panelin "Kâr neden değişti?" penceresiyle aynı hesap. */
  profitWhy: (s: Scope, spread: boolean) => ReturnType<FinanceReportsService['profitWhy']>;
  /** Panelin "Şube" dökümüyle aynı tahmini kâr. */
  branchProfit: (s: Scope, spread: boolean) => ReturnType<FinanceReportsService['profitBranches']>;
  /** Bu ayın başabaş cirosu; paneldeki kartla aynı hesap. */
  breakEven: (s: Scope) => ReturnType<FinanceReportsService['breakEven']>;
  /** Personel maliyeti ve verilen dönemle farkı; Personel maliyeti sayfasıyla aynı hesap. */
  laborCost: (s: Scope, before: DayRange) => ReturnType<LaborReportService['compare']>;
  /** Stok değeri ve dönem başına göre farkı; stok durumuyla aynı hesap. */
  stockValue: (businessIds: string[], branchId?: string) => ReturnType<StockLevelsService['valueChange']>;
  /** Satın alma özetindeki "Daha ucuza alabilirdiniz" ile aynı hesap. */
  purchaseSavings: (s: Scope) => ReturnType<PurchasingInsightsService['savings']>;
  /** Finans raporları sayfası. */
  financeLink: (tab: string) => ToolSource;
  loyalty: (q: TransactionQueryDto) => ReturnType<LoyaltyService['transactions']>;
  hours: (q: DayRange & { branchIds: string[] }) => ReturnType<WorkingHoursService['report']>;
}
type Run = (kit: PresetKit, ctx: Ctx) => Promise<Answer>;

/** Ürün dökümü şube şube okunur; bir yanıtta en çok bu kadar şube. */
const BRANCHES = 20;
const TOP = 3;
/** Şube tablolarının satır sınırı. */
const BRANCH_ROWS = 100;

type Row = Record<string, unknown>;
const branchId = (r: Row) => (r._link as { params: { branchId: string } }).params.branchId;
const branchName = (r: Row) => `${r.business} · ${r.branch}`;
/** Satış sayıları raporunun satırları, net adede göre; iadesi satışından çok olan ürün "çok satan" sayılmaz. */
const byQuantity = (r: ReportResult) =>
  r.rows.filter((x) => num(x.quantity) > 0).map((x) => ({ product: String(x.label), quantity: num(x.quantity), revenue: num(x.revenue), sharePct: num(x.share) }))
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.product.localeCompare(b.product, 'tr'));

// ---- Şubeler ----

const branchTopProducts: Run = (kit) => {
  // Sınır yanıtın tamamı içindir: her para birimi için ayrı ayrı sayılmaz.
  let left = BRANCHES;
  return kit.collect([say('Şube'), say('Ürün'), say('Adet'), say('Satış tutarı')], [kit.link(say('Satış sayıları'), 'sell-counts', { groupBy: 'product' })], { rows: BRANCHES * TOP }, async (s, fmt) => {
    const limit = left;
    const selling = (await kit.report('branches', s.q)).rows.filter((r) => num(r.receipts));
    const branches = [];
    for (const r of selling.slice(0, limit)) {
      const products = byQuantity(await kit.report('sell-counts', { groupBy: 'product', branchId: branchId(r) })).slice(0, TOP);
      branches.push({ branch: branchName(r), products: products.map(({ product, quantity, revenue }) => ({ product, quantity, revenue })) });
    }
    left -= branches.length;
    const found = branches.filter((b) => b.products.length);
    const data = { branches };
    if (selling.length && !limit) return { text: say('{count} şubenin ürünleri okunmadı; şubenin adını yazın.', { count: nf(selling.length) }), rows: [], data };
    if (!found.length) return { text: selling.length ? say('fişlerde ürün bilgisi yok; ürün dökümü çıkarılamıyor.') : say('kayıtlı satış yok.'), rows: [], data };
    const more = selling.length - branches.length;
    return {
      text: say('{count} şubede en çok satan: {found}. Sıra net satış adedine göredir.', { count: nf(found.length), found: found.map((b) => say('{branch}: {product} ({quantity} adet)', { branch: b.branch, product: b.products[0].product, quantity: nf(b.products[0].quantity) })).join('; ') }) +
        (more > 0 ? ' ' + say('Cirosu en yüksek {limit} şube okundu; diğer {more} şube için adını yazın.', { limit: nf(limit), more: nf(more) }) : ''),
      rows: found.flatMap((b) => b.products.map((p): Cell[] => [b.branch, p.product, p.quantity, fmt(p.revenue)])),
      data,
    };
  });
};

const branchBasket: Run = (kit, ctx) => {
  const { previous, running } = ctx.period;
  const sources = [kit.link(say('Şube ciroları'), 'branches'), kit.link(say('Şube ciroları · Önceki dönem'), 'branches', {}, previous)];
  const note = running ? say('Bugün henüz bitmediği için ortalama gün sonunda değişebilir.') : undefined;
  return kit.collect([say('Şube'), say('Ortalama hesap'), say('Önceki dönem'), say('Değişim'), say('Fiş')], sources, { range: { from: previous.from, to: ctx.period.to }, note, rows: BRANCH_ROWS }, async (s, fmt) => {
    const [now, before] = [await kit.report('branches', s.q), await kit.report('branches', s.q, previous)];
    const old = new Map(before.rows.map((r) => [branchId(r), r]));
    const seen = new Set(now.rows.map(branchId));
    const list = [...now.rows.map((r) => ({ r, now: r as Row | undefined, before: old.get(branchId(r)) })), ...before.rows.filter((r) => !seen.has(branchId(r))).map((r) => ({ r, now: undefined, before: r as Row | undefined }))]
      .map((x) => {
        const [avg, previousAvg] = [num(x.now?.receipts) ? num(x.now!.avgBasket) : null, num(x.before?.receipts) ? num(x.before!.avgBasket) : null];
        return { branch: branchName(x.r), avgBasket: avg, previousAvgBasket: previousAvg, changePct: avg === null || previousAvg === null ? null : change(avg, previousAvg), receipts: num(x.now?.receipts) };
      })
      .filter((x) => x.avgBasket !== null || x.previousAvgBasket !== null);
    const [avg, previousAvg] = [num(now.totals?.avgBasket), num(before.totals?.avgBasket)];
    const [has, had] = [list.some((x) => x.avgBasket !== null), list.some((x) => x.previousAvgBasket !== null)];
    const data = { avgBasket: has ? avg : null, previousAvgBasket: had ? previousAvg : null, changePct: has && had ? change(avg, previousAvg) : null, previousFrom: previous.from, previousTo: previous.to, branches: list };
    if (!list.length) return { text: say('bu dönemde de önceki dönemde de kayıtlı satış yok; ortalama hesaplanamıyor.'), rows: [], data };
    const span = say('önceki dönemde ({previous})', { previous: rangeText(previous) });
    return {
      text: `${has ? say('Ortalama hesap {avg}', { avg: fmt(avg) }) : say('Kayıtlı satış yok')}; ${span} ${had ? `${fmt(previousAvg)}${data.changePct === null ? '' : ` (${signedPct(data.changePct)})`}` : say('kayıtlı satış yok, değişim hesaplanamıyor')}.${now.basis ? ` ${now.basis}.` : ''}`,
      rows: list.map((x) => [x.branch, x.avgBasket === null ? say('Satış yok') : fmt(x.avgBasket), x.previousAvgBasket === null ? say('Satış yok') : fmt(x.previousAvgBasket), x.changePct === null ? '—' : signedPct(x.changePct), x.receipts]),
      data,
    };
  });
};

/** Tutar gösterilmediği için para birimi ayrımı gerekmez. */
const branchNoSales: Run = async (kit, ctx) => {
  const { period } = ctx;
  const live = ctx.branches.filter((b) => b.active);
  const ids = live.map((b) => b.id);
  const sold = new Map((await kit.read((tx) => tx.$queryRaw<{ id: string; last: string | null; n: number }[]>(Prisma.sql`
    SELECT s.branch_id::text AS id, to_char(MAX(s.business_date), 'YYYY-MM-DD') AS last, (COUNT(*) FILTER (WHERE s.business_date >= ${period.from}::date))::int AS n
    FROM sales s WHERE s.branch_id = ANY(${ids}::uuid[]) AND s.business_date BETWEEN ${addDays(period.from, -LAST_SALE_DAYS)}::date AND ${period.to}::date AND s.type = 'SALE' AND s.status = 'COMPLETED'
    GROUP BY 1`))).map((r) => [r.id, r]));
  const idle = live.filter((b) => !sold.get(b.id)?.n).map((b) => ({ branch: `${b.business} · ${b.name}`, lastSale: sold.get(b.id)?.last ?? null }));
  const sources = [kit.link(say('Şube gelir raporu'), 'branches')];
  const data = { from: period.from, to: period.to, branches: live.length, withoutSales: idle };
  const late = period.running ? ' ' + say('Satışlar kasadan geç geliyorsa liste değişebilir.') : '';
  if (!live.length) return { text: say('{when}: etkin şube yok.', { when: ctx.when }), sources, data };
  if (idle.length === live.length) return { text: `${ctx.when}: ${live.length > 1 ? say('{count} şubenin hiçbirinde kapanan satış fişi yok', { count: nf(live.length) }) : say('kapanan satış fişi yok')}.${late}`, sources, data };
  if (!idle.length) return { text: say('{when}: satışı olmayan şube yok; {count} etkin şubenin hepsinde satış var.', { when: ctx.when, count: nf(live.length) }), sources, data };
  return {
    text: say('{when}: {count} etkin şubenin {count2} tanesinde kapanan satış fişi yok.{late}{part}', { when: ctx.when, count: nf(live.length), count2: nf(idle.length), late, part: idle.length > BRANCH_ROWS ? ' ' + say('Tabloda ilk {BRANCH_ROWS} şube gösteriliyor.', { BRANCH_ROWS }) : '' }),
    table: { columns: [say('Şube'), say('Son satış günü')], rows: idle.slice(0, BRANCH_ROWS).map((b) => [b.branch, b.lastSale ? rangeText({ from: b.lastSale, to: b.lastSale }) : say('Önceki {LAST_SALE_DAYS} günde yok', { LAST_SALE_DAYS })]) },
    rowCount: idle.length,
    sources,
    data,
  };
};
/** Satışı olmayan şubenin son satışı bu kadar gün geriye aranır. */
const LAST_SALE_DAYS = 60;

const branchList: Run = (kit) =>
  kit.collect([say('Şube'), say('Net ciro'), say('Fiş'), say('Pay')], [kit.link(say('Şube gelir raporu'), 'branches')], { idle: 'finance', rows: BRANCH_ROWS }, async (s, fmt) => {
    const r = await kit.report('branches', s.q);
    const list = r.rows.map((x) => ({ branch: branchName(x), net: num(x.net), receipts: num(x.receipts), sharePct: num(x.share), sold: !!(num(x.receipts) || num(x.net)) }));
    const net = num(r.totals?.net);
    const none = !list.some((x) => x.sold);
    return {
      text: say('{count} şube{part}. {part2}', { count: nf(list.length), part: list.length === 1 ? ` (${list[0].branch})` : '', part2: none ? say('Bu dönemde kayıtlı satış yok.') : say('Toplam net ciro {net}, {num} fiş.', { net: fmt(net), num: nf(num(r.totals?.receipts)) }) }),
      rows: none && list.length === 1 ? [] : list.map((x) => [x.branch, x.sold ? fmt(x.net) : say('Satış yok'), x.receipts, net > 0 ? pctText(x.sharePct) : '—']),
      data: { net, receipts: num(r.totals?.receipts), branches: list.map(({ sold: _sold, ...x }) => x) },
    };
  });

// ---- Satış ve ürünler ----

const ORDER_TYPE: Record<string, string> = { DINE_IN: 'Masalı', TAKEAWAY: 'Gel-al', DELIVERY: 'Paket', '': 'Kanal bilgisi yok' };
const hourRange = (key: string) => `${key.padStart(2, '0')}:00–${String((Number(key) + 1) % 24).padStart(2, '0')}:00`;
/** Neden tablosunda ürün ve saat başına en çok bu kadar satır. */
const WHY_ROWS = 4;
/** Farkın bundan küçük payı cümlede söylenmez, tabloda durur. */
const SMALL_EFFECT = 0.05;

const revenueWhy: Run = (kit, ctx) => {
  const { previous, running } = ctx.period;
  const span = rangeText(previous) + (running ? say(', aynı saate kadar') : '');
  return kit.collect([say('Neden'), say('Önce'), say('Şimdi'), say('Fark')], [kit.link(say('Şube gelir raporu'), 'branches')], { range: { from: previous.from, to: ctx.period.to }, rows: 60 }, async (s, fmt) => {
    const w = await kit.why(s);
    const r = w.result;
    if (!r) return { text: say('iki dönemin para birimi farklı olduğu için karşılaştırılmadı.'), rows: [], data: { comparable: false } };
    const { before, after, split, hints } = r;
    const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
    const pct = change(after.net, before.net);
    const data = { net: after.net, previousNet: before.net, diff: r.diff, changePct: pct, previousFrom: previous.from, previousTo: previous.to, sameTime: running, split, before, after, products: r.products.items, hours: r.hours.items, branches: r.branches.items, channels: r.channels.items, hints };
    if (!before.receipts && !after.receipts) return { text: say('bu dönemde ve karşılaştırılan dönemde ({span}) satış yok.', { span }), rows: [], data };
    if (!before.receipts) return { text: say('Net ciro {after}. Karşılaştırılan dönemde ({span}) satış olmadığı için farkın nedeni hesaplanamıyor.', { after: fmt(after.net), span }), rows: [], data };
    const head = { after: fmt(after.net), before: fmt(before.net), span, diff: fmt(Math.abs(r.diff)), pct: pct === null ? '' : ` (${signedPct(pct)})` };
    const parts = [
      { effect: split.receipts, text: 'Fiş sayısı {before} iken {after} oldu; ciroya etkisi {effect}.', name: say('Fiş sayısı'), from: nf(before.receipts), to: nf(after.receipts) },
      { effect: split.basket, text: 'Fiş ortalaması {before} iken {after} oldu; ciroya etkisi {effect}.', name: say('Fiş ortalaması'), from: fmt(before.avgBasket), to: fmt(after.avgBasket) },
      { effect: split.returns, text: 'İade {before} iken {after} oldu; ciroya etkisi {effect}.', name: say('İade'), from: fmt(before.returns), to: fmt(after.returns) },
    ].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    // Ciro düştüyse en çok düşen, arttıysa en çok artan söylenir.
    const most = (items: WhyChange[]) => (r.diff ? items.find((i) => Math.sign(i.diff) === Math.sign(r.diff)) : undefined);
    const named = (i: WhyChange | undefined, down: string, up: string, name: (i: WhyChange) => string) => (i ? [say(r.diff < 0 ? down : up, { name: name(i), diff: signed(i.diff) })] : []);
    const channel = (i: WhyChange) => i.name ?? (i.key in ORDER_TYPE ? say(ORDER_TYPE[i.key]) : i.key);
    const plain = (i: WhyChange) => i.name ?? '–';
    const [days, gap] = [spanDays(ctx.period), Math.round((Date.parse(ctx.period.from) - Date.parse(previous.from)) / 86_400_000)];
    const text = [
      say(r.diff < 0 ? 'Net ciro {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} azaldı{pct}.' : r.diff > 0 ? 'Net ciro {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} arttı{pct}.' : 'Net ciro {after}. Karşılaştırılan dönemde de ({span}) aynıydı.', head),
      ...parts.filter((p) => p.effect && Math.abs(p.effect) >= Math.abs(r.diff) * SMALL_EFFECT).map((p) => say(p.text, { before: p.from, after: p.to, effect: signed(p.effect) })),
      ...named(r.branches.items.length > 1 ? most(r.branches.items) : undefined, 'En çok düşen şube {name} ({diff}).', 'En çok artan şube {name} ({diff}).', plain),
      ...named(most(r.products.items), 'En çok düşen ürün {name} ({diff}).', 'En çok artan ürün {name} ({diff}).', plain),
      ...named(most(r.hours.items), 'En çok düşen saat {name} ({diff}).', 'En çok artan saat {name} ({diff}).', (i) => hourRange(i.key)),
      ...hints.fewerDays.slice(0, 2).map((b) => say('{branch} şubesinde {after} gün satış var, önceki dönemde {before} gün vardı.', { branch: b.name, after: nf(b.after), before: nf(b.before) })),
      ...(after.discount > before.discount ? [say('İndirim {amount} arttı.', { amount: fmt(after.discount - before.discount) })] : []),
      ...(after.cancelled > before.cancelled ? [say('İptal edilen fişler {amount} arttı; iptal ciroya girmez.', { amount: fmt(after.cancelled - before.cancelled) })] : []),
      ...(days % 7 && gap % 7 ? [say('İki dönemde haftanın günleri aynı değil; hafta sonu farkı yanıltabilir.')] : []),
    ].join(' ');
    const row = (label: string, i: WhyChange): Cell[] => [label, fmt(i.before), fmt(i.after), signed(i.diff)];
    return {
      text,
      rows: [
        ...parts.filter((p) => p.effect || p.from !== p.to).map((p): Cell[] => [p.name, p.from, p.to, signed(p.effect)]),
        ...(r.branches.items.length > 1 ? r.branches.items.map((i) => row(say('Şube: {name}', { name: plain(i) }), i)) : []),
        ...r.products.items.slice(0, WHY_ROWS).map((i) => row(say('Ürün: {name}', { name: plain(i) }), i)),
        ...r.hours.items.slice(0, WHY_ROWS).map((i) => row(say('Saat: {name}', { name: hourRange(i.key) }), i)),
        ...(r.channels.items.length > 1 ? r.channels.items.map((i) => row(say('Kanal: {name}', { name: channel(i) }), i)) : []),
      ],
      data,
    };
  });
};

const PROFIT_PART = { revenue: 'Ciro', expenses: 'Giderler', fixedCosts: 'Sabit maliyetler', staffCost: 'Personel maliyeti', otherPayments: 'Diğer ödemeler', otherCollections: 'Diğer tahsilatlar' };

const profitWhy: Run = (kit, ctx) => {
  const { from, to, running } = ctx.period;
  const previous = profitWhyRange(from, to, 'previous');
  const span = rangeText(previous);
  // Ay ortasından başlayan dönemde kira yalnız bir yana düşmesin.
  const spread = !from.endsWith('-01');
  const note = [
    ...(spread ? [say('Aylık ve yıllık sabit maliyetler günlere yayılarak hesaplandı.')] : []),
    ...(running ? [say('Bugün henüz bitmedi; bugünün cirosu ve giderleri eksik olabilir.')] : []),
    say('Bu işletme içi bir tahmindir; vergi, amortisman ve stok hareketi içermez.'),
  ].join(' ');
  return kit.collect([say('Neden'), say('Önce'), say('Şimdi'), say('Kâra etkisi')], [kit.financeLink(say('Tahmini kâr'))], { idle: 'finance', range: { from: previous.from, to }, rows: 60, note }, async (s, fmt) => {
    const w = await kit.profitWhy(s, spread);
    const r = w.result;
    if (!r) return { text: say('iki dönemin para birimi farklı olduğu için karşılaştırılmadı.'), rows: [], data: { comparable: false } };
    const { hints } = r;
    const [after, before] = [r.after.profit, r.before.profit];
    const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
    // Zarardan ya da sıfırdan başlayan farkın yüzdesi anlam taşımaz.
    const pct = before > 0 ? change(after, before) : null;
    // Sabit maliyetin adı kişi adı olabilir; yalnız tabloda durur.
    const data = { profit: after, previousProfit: before, diff: r.diff, changePct: pct, previousFrom: previous.from, previousTo: previous.to, spread, effects: r.effects, categories: r.categories.items.map(({ name, before: b, after: a, diff }) => ({ name, before: b, after: a, diff })), hints };
    if (!r.effects.length) return { text: say('bu dönemde ve karşılaştırılan dönemde ({span}) ciro ya da gider kaydı yok.', { span }), rows: [], data };
    const head = { after: fmt(after), before: fmt(before), span, diff: fmt(Math.abs(r.diff)), pct: pct === null ? '' : ` (${signedPct(pct)})` };
    // Kâr düştüyse en çok artan, arttıysa en çok azalan gider türü söylenir.
    const cost = r.diff ? r.categories.items.find((i) => Math.sign(i.diff) === -Math.sign(r.diff)) : undefined;
    const text = [
      say(r.diff < 0 ? 'Tahmini net kâr {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} azaldı{pct}.' : r.diff > 0 ? 'Tahmini net kâr {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} arttı{pct}.' : 'Tahmini net kâr {after}. Karşılaştırılan dönemde de ({span}) aynıydı.', head),
      ...r.effects.filter((e) => e.effect && Math.abs(e.effect) >= Math.abs(r.diff) * SMALL_EFFECT).map((e) => say('{name} {before} iken {after} oldu; kâra etkisi {effect}.', { name: say(PROFIT_PART[e.key]), before: fmt(e.before), after: fmt(e.after), effect: signed(e.effect) })),
      ...(cost?.name ? [say(r.diff < 0 ? 'En çok artan gider türü {name} ({diff}).' : 'En çok azalan gider türü {name} ({diff}).', { name: cost.name, diff: signed(cost.diff) })] : []),
      ...(hints.noRevenue.after ? [say('Bu dönemde ciro kaydı yok.')] : []),
      ...(hints.noRevenue.before ? [say('Karşılaştırılan dönemde ciro kaydı yok.')] : []),
      ...(hints.noExpenses.after ? [say('Bu dönemde hiç gider girilmemiş; giderler girilince kâr düşer.')] : []),
      ...(hints.noExpenses.before ? [say('Karşılaştırılan dönemde hiç gider girilmemiş; o dönemin kârı olduğundan yüksek görünebilir.')] : []),
      ...(hints.pendingFixedCosts ? [say('Sabit maliyetlerin {pendingFixedCosts} tutarı henüz ödenmedi.', { pendingFixedCosts: fmt(hints.pendingFixedCosts) })] : []),
      ...(hints.staff === 'OK' ? [] : [say(hints.staff === 'EXCLUDED' ? 'Personel maliyeti kıyasa girmedi.' : 'Personel maliyeti eksik olduğu için fark kesin değil.')]),
    ].join(' ');
    const row = (label: string, i: { before: number; after: number }, effect: number): Cell[] => [label, fmt(i.before), fmt(i.after), signed(effect)];
    return {
      text,
      rows: [
        ...r.effects.map((e) => row(say(PROFIT_PART[e.key]), e, e.effect)),
        ...r.categories.items.map((i) => row(say('Gider: {name}', { name: i.name ?? '–' }), i, -i.diff)),
        ...r.fixedCosts.items.map((i) => row(say('Sabit maliyet: {name}', { name: i.name ?? '–' }), i, -i.diff)),
      ],
      data,
    };
  });
};

const branchProfit: Run = (kit, ctx) => {
  const { from, to, running } = ctx.period;
  const spread = !from.endsWith('-01');
  const previous = profitWhyRange(from, to, 'previous');
  const note = [
    say('Fark sütunu {span} dönemine göredir.', { span: rangeText(previous) }),
    ...(spread ? [say('Aylık ve yıllık sabit maliyetler günlere yayılarak hesaplandı.')] : []),
    ...(running ? [say('Bugün henüz bitmedi; bugünün cirosu ve giderleri eksik olabilir.')] : []),
    say('Bu işletme içi bir tahmindir; vergi, amortisman ve stok hareketi içermez.'),
  ].join(' ');
  const columns = [say('Şube'), say('Ciro'), say('Gider ve maliyet'), say('Tahmini net kâr'), say('Kâr marjı'), say('Fark')];
  return kit.collect(columns, [kit.financeLink(say('Tahmini kâr'))], { idle: 'finance', rows: BRANCH_ROWS, note }, async (s, fmt) => {
    const r = await kit.branchProfit(s, spread);
    const cost = (x: (typeof r.rows)[number]) => x.expenses + x.fixedCosts + (x.staffCost ?? 0) + x.otherPayments - x.otherCollections;
    const known = r.rows.filter((x) => x.hasRevenue || cost(x));
    const data = { branches: r.rows.map((x) => ({ branch: x.label, revenue: x.revenue, cost: cost(x), profit: x.profit, marginPct: x.marginPct, previousProfit: x.previousProfit, staffStatus: x.staffStatus })) };
    if (!known.length) return { text: say('girilmiş ciro ya da gider yok; kâr hesaplanamıyor.'), rows: [], data };
    const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
    const names = (list: typeof known) => list.slice(0, TOP).map((x) => `${x.label} (${fmt(x.profit)})`).join(', ') + (list.length > TOP ? ' ' + say('ve {n} şube daha', { n: nf(list.length - TOP) }) : '');
    const only = (list: typeof known) => list.slice(0, TOP).map((x) => x.label).join(', ') + (list.length > TOP ? ' ' + say('ve {n} şube daha', { n: nf(list.length - TOP) }) : '');
    const [winning, losing] = [known.filter((x) => x.profit > 0), known.filter((x) => x.profit < 0).reverse()];
    // Gideri ya da personel maliyeti eksik şube olduğundan kârlı görünür.
    const costless = known.filter((x) => x.hasRevenue && !x.expenses && !x.fixedCosts);
    const staffless = known.filter((x) => x.staffStatus !== 'OK');
    const text = [
      winning.length ? say('En kârlı: {names}.', { names: names(winning) }) : say('Kâr eden şube yok.'),
      losing.length ? say('Zarar eden: {names}.', { names: names(losing) }) : say('Zarar eden şube yok.'),
      ...(costless.length ? [say('Gideri girilmemiş: {names}; bu yüzden olduğundan kârlı görünür.', { names: only(costless) })] : []),
      ...(staffless.length ? [say('Personel maliyeti eksik: {names}; gerçek kâr daha düşük olabilir.', { names: only(staffless) })] : []),
    ].join(' ');
    return {
      text,
      rows: known.map((x) => [x.label, x.hasRevenue ? fmt(x.revenue) : say('Kayıt yok'), fmt(cost(x)), fmt(x.profit), x.marginPct === null ? '—' : pctText(x.marginPct), x.previousProfit === null ? '—' : signed(x.profit - x.previousProfit)]),
      data,
    };
  });
};

const NO_BREAK_EVEN: Record<string, string> = {
  NO_REVENUE: 'başabaş hesabı için ciro ve gider kaydı olan en az iki hafta gerekir.',
  NO_EXPENSES: 'mal alışı gibi ciroyla artan bir gider girilmemiş; başabaş ciro hesaplanamıyor.',
  NO_FULL_MONTH: 'satış geçen ayın ortasında başladığı için örnek alınacak tam ay henüz yok; hesap bu ayın ilk iki haftası dolunca çıkar.',
  NO_FIXED: 'bu ay için kira ya da maaş gibi sabit bir maliyet girilmemiş; başabaş ciro hesaplanamıyor.',
  NO_MARGIN: 'son aylarda girilen giderler cirodan yüksek; bu oranla masraf hiçbir ciroda çıkmaz.',
};

const NO_STAFF_COST = {
  EXCLUDED: 'Personel maliyeti bu hesapta yok; gerçekte daha çok ciro gerekir.',
  INCOMPLETE: 'Bazı çalışanların maliyeti eksik; gerçekte daha çok ciro gerekebilir.',
  NONE: 'Personel maliyeti girilmemiş; çalışanınız varsa gerçekte daha çok ciro gerekir.',
};

const breakEven: Run = (kit) => {
  const note = say('Bu işletme içi bir tahmindir; girilmeyen gider hesapta yoktur.');
  return kit.collect([say('Kalem'), say('Tutar')], [kit.financeLink(say('Tahmini kâr'))], { idle: 'finance', note }, async (s, fmt) => {
    const d = await kit.breakEven(s);
    const { result: r, fixed } = d;
    const { variablePct, breakEven: needed, perDay, daysLeft, pace, day, reached, projected } = r ?? {};
    const data = { status: d.status, revenue: d.revenue, fixedCosts: fixed.total, staffStatus: d.staffStatus, partialBasis: d.basis.partial, needed, variablePct, perDay, daysLeft, dailyAverage: pace, day, reached, projected };
    if (!r) return { text: say(NO_BREAK_EVEN[d.status]), rows: [], data };
    const on = (x: string) => rangeText({ from: x, to: x });
    const text = [
      say('Masrafı çıkarmak için {needed} ciro gerekiyor; şu ana kadar {revenue} yapıldı.', { needed: fmt(r.breakEven), revenue: fmt(d.revenue) }),
      r.reached ? say('Masraf {day} günü çıktı.', { day: on(r.day!) })
        : [r.day ? say('Bu gidişle masraf {day} günü çıkar.', { day: on(r.day) }) : say('Bu gidişle masraf bu ay çıkmıyor.'),
          say('Bugün dahil kalan {n} günde günlük {perDay} gerekiyor; son dört haftada günlük ortalama {pace} yapıldı.', { n: nf(r.daysLeft), perDay: fmt(r.perDay), pace: fmt(r.pace) })].join(' '),
      ...(d.basis.partial ? [say('Hesap yalnız bu ayın geçen günlerine dayanır.')] : []),
      ...(d.staffStatus === 'OK' ? [] : [say(NO_STAFF_COST[d.staffStatus])]),
    ].join(' ');
    return {
      text,
      rows: [
        [say('Gereken ciro'), fmt(r.breakEven)],
        [say('Bu ayki ciro'), fmt(d.revenue)],
        [say('Sabit maliyetler'), fmt(fixed.recurring)],
        [say('Her ay aynı giderler'), fmt(fixed.expenses)],
        [say('Personel maliyeti'), fixed.staff === null ? '—' : fmt(fixed.staff)],
        [say('Ciroyla artan giderlerin payı'), pctText(r.variablePct)],
        [say('Bu gidişle ay sonu cirosu'), fmt(r.projected.revenue)],
        [say('Bu gidişle ay sonu kârı'), fmt(r.projected.profit)],
      ],
      data,
    };
  });
};

/** Gün defterinin okuduğu en uzun dönem. */
const LEDGER_DAYS = 92;
const daysOf = (r: DayRange) => Array.from({ length: spanDays(r) }, (_, i) => addDays(r.from, i));
const dayText = (day: string) => rangeText({ from: day, to: day });
const refuse = (text: string): Answer => ({ text, sources: [], denied: true });

const dailySales: Run = async (kit, ctx) => {
  const { period } = ctx;
  if (spanDays(period) > LEDGER_DAYS) return refuse(say('Gün defteri en fazla {LEDGER_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { LEDGER_DAYS }));
  const note = period.running ? say('Bugün henüz bitmedi.') : undefined;
  return kit.collect([say('Gün'), say('Net ciro'), say('Fiş'), say('İade'), say('İndirim')], [kit.link(say('Gün defteri'), 'ledger')], { note, rows: LEDGER_DAYS }, async (s, fmt) => {
    const r = await kit.report('ledger', s.q);
    const found = new Map(r.rows.map((x) => [String(x.day), x]));
    const days = daysOf(period).map((day) => {
      const x = found.get(day);
      return { day, net: num(x?.net), receipts: num(x?.receipts), returns: num(x?.returns), discount: num(x?.discount) };
    });
    const sold = days.filter((d) => d.receipts || d.net);
    const [net, receipts] = [num(r.totals?.net), num(r.totals?.receipts)];
    const data = { net, receipts, days };
    if (!sold.length) return { text: say('kayıtlı satış yok.'), rows: [], data };
    // Süren gün en düşük gün sayılmaz: henüz bitmedi.
    const ended = sold.filter((d) => !period.running || d.day !== period.to);
    const best = sold.reduce((a, d) => (d.net > a.net ? d : a));
    const low = ended.length > 1 ? ended.reduce((a, d) => (d.net < a.net ? d : a)) : null;
    const empty = days.length - sold.length;
    return {
      text: say('Net ciro {net}, {receipts} fiş. En yüksek gün {day}: {net2}.{part}{part2}', { net: fmt(net), receipts: nf(receipts), day: dayText(best.day), net2: fmt(best.net), part: low && low.day !== best.day ? ' ' + say('En düşük gün {day}: {net}.', { day: dayText(low.day), net: fmt(low.net) }) : '', part2: empty ? ' ' + say('{empty} günde satış yok.', { empty: nf(empty) }) : '' }),
      rows: days.map((d) => (d.receipts || d.net ? [dayText(d.day), fmt(d.net), d.receipts, fmt(d.returns), fmt(d.discount)] : [dayText(d.day), say('Satış yok'), 0, '—', '—'])),
      data,
    };
  });
};

const topProducts: Run = (kit) => {
  const params = { groupBy: 'product' };
  return kit.collect([say('Ürün'), say('Adet'), say('Satış tutarı'), say('Pay')], [kit.link(say('Satış sayıları'), 'sell-counts', params)], {}, async (s, fmt) => {
    const r = await kit.report('sell-counts', { ...params, ...s.q });
    const products = byQuantity(r);
    const revenue = num(r.totals?.revenue);
    const data = { revenue, productCount: products.length, products: products.slice(0, PRODUCTS) };
    if (!products.length) return { text: say('kayıtlı ürün satışı yok.'), rows: [], data };
    const [top] = products;
    return {
      text: say('En çok satan ürün {product}: {quantity} adet, {revenue}. {count} ürün satıldı, ürün satış tutarı {revenue2}. Sıra net satış adedine göredir.', { product: top.product, quantity: nf(top.quantity), revenue: fmt(top.revenue), count: nf(products.length), revenue2: fmt(revenue) }),
      rows: products.map((p) => [p.product, p.quantity, fmt(p.revenue), revenue > 0 ? pctText(p.sharePct) : '—']),
      data,
    };
  });
};
/** Ham veride verilen en çok ürün. */
const PRODUCTS = 50;

// ---- Gelir ve gider ----

/** İndirimler raporunun okuduğu en uzun dönem. */
const DISCOUNT_DAYS = 365;
const discounts: Run = async (kit, ctx) => {
  if (spanDays(ctx.period) > DISCOUNT_DAYS) return refuse(say('İndirimler raporu en fazla {DISCOUNT_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { DISCOUNT_DAYS }));
  const [byName, byReason] = [{ groupBy: 'name' }, { groupBy: 'reason' }];
  return kit.collect([say('Dağılım'), say('İndirim'), say('Fiş'), say('Tutar'), say('Pay')], [kit.link(say('İndirimler'), 'discounts', byName), kit.link(say('İndirimler · Neden'), 'discounts', byReason)], { rows: 30 }, async (s, fmt) => {
    const [names, reasons] = [await kit.report('discounts', { ...byName, ...s.q }), await kit.report('discounts', { ...byReason, ...s.q })];
    const list = (r: ReportResult) => r.rows.map((x) => ({ name: String(x.label), receipts: num(x.receipts), discount: num(x.discount), sharePct: num(x.share) }));
    const [total, receipts, rate] = [num(names.totals?.discount), num(names.totals?.receipts), num(names.totals?.rate)];
    const data = { discount: total, receipts, ratePct: rate, byName: list(names).slice(0, 15), byReason: list(reasons).slice(0, 15) };
    if (!names.rows.length) return { text: say('indirimli fiş yok.'), rows: [], data };
    const [top] = data.byName;
    const more = Math.max(names.rows.length, reasons.rows.length) > 15 ? ' ' + say('Her dağılımın ilk 15 satırı gösteriliyor.') : '';
    return {
      text: say('İndirim toplamı {total}, {receipts} fişte; indirim öncesi tutarın {rate} kadarı. En yüksek: {name} {discount}.{more}', { total: fmt(total), receipts: nf(receipts), rate: pctText(rate), name: top.name, discount: fmt(top.discount), more }),
      rows: [...data.byName.map((x): Cell[] => [say('İndirim adı'), x.name, x.receipts, fmt(x.discount), pctText(x.sharePct)]), ...data.byReason.map((x): Cell[] => [say('Neden'), x.name, x.receipts, fmt(x.discount), pctText(x.sharePct)])],
      data,
    };
  });
};

const CASH_OUT_KINDS: Record<string, string> = { OUT: 'Para çıkışı', DROP: 'Ara çekim', EXPENSE: 'Kasadan ödenen gider' };
/** Kasa hareketleri ekranındaki çıkışlar; gün, hareketin bağlı olduğu kasa oturumunun iş günüdür. */
const cashOut: Run = (kit, ctx) =>
  kit.collect([say('Şube'), say('Çıkış türü'), say('Adet'), say('Tutar')], [{ label: say('Kasa hareketleri'), path: '/panel/satis-ekrani/kasa' }], { idle: 'till', rows: BRANCH_ROWS }, async (s, fmt) => {
    const { from, to } = ctx.period;
    const branches = ctx.branches.filter((b) => (!s.q.branchId || b.id === s.q.branchId) && (!s.q.businessId || b.businessId === s.q.businessId));
    const names = new Map(branches.map((b) => [b.id, `${b.business} · ${b.name}`]));
    const raw = await kit.read((tx) => tx.$queryRaw<{ branch: string; kind: string; n: number; amount: number }[]>(Prisma.sql`${tillOut([...names.keys()], from, to)} ORDER BY amount DESC, branch, kind`));
    const rows = raw.map((r) => ({ branch: names.get(r.branch)!, kind: say(CASH_OUT_KINDS[r.kind]), count: r.n, amount: r.amount }));
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const byKind = Object.values(CASH_OUT_KINDS).map((k) => say(k)).map((kind) => ({ kind, amount: rows.filter((r) => r.kind === kind).reduce((a, r) => a + r.amount, 0) })).filter((k) => k.amount);
    const data = { total, byKind, rows };
    if (!rows.length) return { text: say('kasadan para çıkışı kaydı yok.'), rows: [], data };
    return {
      text: say('Kasadan çıkan para {total} ({byKind}). Nakit iadeler ve ödenen bahşişler bu toplama girmez.', { total: fmt(total), byKind: byKind.map((k) => `${inline(k.kind)} ${fmt(k.amount)}`).join(', ') }),
      rows: rows.map((r) => [r.branch, r.kind, r.count, fmt(r.amount)]),
      data,
    };
  });
/** Şube ve türe göre kasa çıkışları. Silinen gider sayılmaz, düzeltilen gider son tutarıyla sayılır. Kasa günlerce açık kalabildiği için oturumlu harekette üst tarih sınırı yoktur. */
export const tillOut = (ids: string[], from: string, to: string) => Prisma.sql`
  SELECT branch, kind, COUNT(*)::int AS n, SUM(amount)::float8 AS amount FROM (
    SELECT m.branch_id::text AS branch, m.kind, m.amount FROM pos_cash_movements m LEFT JOIN pos_drawer_sessions d ON d.id = m.session_id AND d.account_id = m.account_id
    WHERE m.branch_id = ANY(${ids}::uuid[]) AND m.kind IN ('OUT','DROP')
      AND m.created_at >= ${from}::date - 3 AND (m.session_id IS NOT NULL OR m.created_at < ${to}::date + 4)
      AND COALESCE(d.business_date, pos_business_day(m.account_id, m.branch_id, m.created_at AT TIME ZONE 'UTC')) BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    SELECT e.branch_id::text, 'EXPENSE', e.amount FROM expenses e
    WHERE e.branch_id = ANY(${ids}::uuid[]) AND e.payment_method = 'CASH_REGISTER' AND e.deleted_at IS NULL AND e.business_date BETWEEN ${from}::date AND ${to}::date
  ) x GROUP BY 1, 2`;

// ---- Personel ----

/** "Ali'nin", "Ayşe'yi", "Mehmet beyin": adın sonuna gelen ek. */
const NAME_SUFFIX = /^(?:[yns]?(?:in|un|i|u|a|e)|n?[dt][ae]n?)$/;
const TITLES = /^(?:bey|hanim|abi|abla|usta)(?:in|i|e|a)?$/;
const sameName = (a: string, b: string) => normalizeTr(a) === normalizeTr(b);
/** Sorudaki ad ile eşleşen kişiler; tam ad yazıldıysa yalnız o. Aynı adın başka yazımı bir kez döner. Kesme işaretinden kalan ek ada katılmaz. */
export function peopleNamed(asked: string[], names: string[]): string[] {
  const words = asked.filter((w, i) => !(i > 0 && (TITLES.test(w) || NAME_SUFFIX.test(w))));
  const fits = (w: string, part: string) => w === part || (part.length > 1 && w.startsWith(part) && NAME_SUFFIX.test(w.slice(part.length)));
  const found = names.filter((name, at) => names.findIndex((x) => sameName(x, name)) === at).filter((name) => {
    const parts = normalizeTr(name).split(' ');
    return words.length > 0 && words.every((w) => parts.some((part) => fits(w, part)));
  });
  const full = found.filter((name) => normalizeTr(name).split(' ').length === words.length);
  return words.length > 1 && full.length ? full : found;
}
const NO_PERSON = 'Yazdığınız adı bu dönemin kayıtlarında bulamadım. Ad kayıttaki gibi yazılmamış, kişinin bu dönemde kaydı olmamış ya da ad görebildiğiniz bir şubeye ait olmayabilir.';
const MANY_PEOPLE = 'Bu ada uyan birden fazla kişi var. Kişinin soyadını da yazın.';
const SHARED_CODE = 'Bu kişinin kasadaki kodu başka bir adla da kayıtlı; satışları birbirinden ayrılamıyor. Şubenin adını da yazın.';

const PEOPLE_PER_PART = 15;
const staffProducts: Run = async (kit, ctx) => {
  const { from, to } = ctx.period;
  const ids = ctx.branches.map((b) => b.id);
  // Kişi, raporun kendi kuralıyla okunur: kalemin personeli, yoksa fişinki.
  const people = await kit.read((tx) => tx.$queryRaw<{ name: string; ref: string | null }[]>(Prisma.sql`
    SELECT DISTINCT COALESCE(i.staff_name, s.staff_name) AS name, COALESCE(i.staff_ref, s.staff_ref) AS ref FROM sales s JOIN sale_items i ON i.sale_id = s.id
    WHERE s.branch_id = ANY(${ids}::uuid[]) AND s.business_date BETWEEN ${from}::date AND ${to}::date AND s.status = 'COMPLETED' AND COALESCE(i.staff_name, s.staff_name) IS NOT NULL`));
  const named = ctx.person.length ? peopleNamed(ctx.person, [...new Set(people.map((p) => p.name))]) : [];
  if (ctx.person.length && !named.length) return refuse(say(NO_PERSON));
  if (named.length > 1) return refuse(say(MANY_PEOPLE));
  if (named.length) {
    const refs = [...new Set(people.filter((p) => sameName(p.name, named[0]) && p.ref).map((p) => p.ref!))];
    if (!refs.length) return refuse(say(NO_PERSON));
    // Rapor kişiyi kasadaki koduyla süzer; kod şubeden şubeye başka kişiye verilmiş olabilir.
    if (people.some((p) => p.ref && refs.includes(p.ref) && !sameName(p.name, named[0]))) return refuse(say(SHARED_CODE));
    const params = { groupBy: 'product', staffs: refs.map(encodeURIComponent).join(',') };
    return kit.collect([say('Kişi'), say('Ürün'), say('Adet'), say('Satış tutarı')], [kit.link(say('Satış sayıları'), 'sell-counts', params)], { rows: 30 }, async (s, fmt) => {
      const r = await kit.report('sell-counts', { ...params, ...s.q });
      const products = byQuantity(r);
      const [quantity, revenue] = [num(r.totals?.quantity), num(r.totals?.revenue)];
      const data = { productCount: products.length, quantity, revenue, products: products.slice(0, PRODUCTS) };
      if (!products.length) return { text: say('bu kişinin kayıtlı ürün satışı yok.'), rows: [], data };
      return { text: say('Bu kişi {count} ürün sattı: {quantity} adet, {revenue}. En çok {product} ({quantity2} adet).{part}', { count: nf(products.length), quantity: nf(quantity), revenue: fmt(revenue), product: products[0].product, quantity2: nf(products[0].quantity), part: refs.length > 1 ? ' ' + say('Aynı adlı kişiler birlikte sayılır.') : '' }), rows: products.map((p) => [named[0], p.product, p.quantity, fmt(p.revenue)]), data };
    });
  }
  const params = { groupBy: 'product', measure: 'quantity' as const };
  return kit.collect([say('Kişi'), say('En çok sattığı ürünler'), say('Toplam adet')], [kit.link(say('Personel dağılımı'), 'staff-matrix', params)], { rows: PEOPLE_PER_PART }, async (s) => {
    // Ekran ilk 15 ürünü ayrı gösterir; kişinin en çok sattığı ürün onların dışında olabilir.
    const r = await kit.report('staff-matrix', { ...params, ...s.q, limit: EXPORT_ROWS });
    const products = r.columns.filter((c) => c.key.startsWith('c_'));
    const unknown = num(r.rows.find((x) => x.staff === NO_STAFF)?.total);
    const list = r.rows.filter((x) => x.staff !== NO_STAFF && num(x.total) > 0).map((x) => ({ staff: String(x.staff), quantity: num(x.total), top: products.map((c) => ({ product: c.label, quantity: num(x[c.key]) })).filter((p) => p.quantity > 0).sort((a, b) => b.quantity - a.quantity).slice(0, TOP) }))
      .sort((a, b) => b.quantity - a.quantity || a.staff.localeCompare(b.staff, 'tr'));
    const data = { people: list.length, quantity: list.reduce((a, x) => a + x.quantity, 0), withoutStaff: unknown };
    if (!list.length) return { text: say('personeli belli ürün satışı yok.'), rows: [], data };
    return { text: say('{count} kişi {quantity} adet ürün sattı.{part} Tek kişinin bütün ürünleri için adını yazın.', { count: nf(list.length), quantity: nf(data.quantity), part: unknown > 0 ? ' ' + say('{unknown} adet satışta personel bilgisi yok.', { unknown: nf(unknown) }) : '' }), rows: list.map((x) => [x.staff, x.top.map((p) => `${p.product} (${nf(p.quantity)})`).join(', '), x.quantity]), data };
  });
};

/** Çalışma saatleri raporunun okuduğu en uzun dönem. */
const HOURS_DAYS = 93;
const signedHours = (minutes: number) => `${minutes > 0 ? '+' : minutes < 0 ? '-' : ''}${hoursText(Math.abs(minutes))}`;
const staffHours: Run = async (kit, ctx) => {
  const { period } = ctx;
  if (spanDays(period) > HOURS_DAYS) return refuse(say('Çalışma saatleri raporu en fazla {HOURS_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { HOURS_DAYS }));
  const r = await kit.hours({ from: period.from, to: period.to, branchIds: ctx.branches.map((b) => b.id) });
  const names = ctx.person.length ? peopleNamed(ctx.person, [...new Set(r.rows.map((x) => x.personName))]) : null;
  if (names && !names.length) return refuse(say(NO_PERSON));
  if (names && names.length > 1) return refuse(say(MANY_PEOPLE));
  const rows = r.rows.filter((x) => (names ? sameName(x.personName, names[0]) : x.workedDays > 0 || x.plannedMinutes > 0)).sort((a, b) => b.activeMinutes - a.activeMinutes || a.personName.localeCompare(b.personName, 'tr'));
  const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((a, x) => a + f(x), 0);
  const worked = rows.filter((x) => x.workedDays > 0).length;
  const data = { from: period.from, to: period.to, people: worked, activeMinutes: sum((x) => x.activeMinutes), breakMinutes: sum((x) => x.breakMinutes), plannedMinutes: sum((x) => x.plannedMinutes) };
  const sources = [{ label: say('Çalışma saatleri'), path: `/panel/calisma-saatleri?${new URLSearchParams({ from: period.from, to: period.to, ...(ctx.branches.length === 1 ? { branchId: ctx.branches[0].id } : {}) })}` }];
  if (!rows.length) return { text: say('{when}: tamamlanmış giriş-çıkış kaydı yok.', { when: ctx.when }), sources, data };
  return {
    text: say('{when}: {worked} kişi toplam {activeMinutes} çalıştı (mola hariç); planlanan {plannedMinutes}. Çıkışı girilmemiş kayıtlar sayılmaz.{part}', { when: ctx.when, worked: nf(worked), activeMinutes: hoursText(data.activeMinutes), plannedMinutes: hoursText(data.plannedMinutes), part: rows.length > HOURS_ROWS ? ' ' + say('Tabloda ilk {HOURS_ROWS} kişi gösteriliyor.', { HOURS_ROWS }) : '' }),
    table: { columns: [say('Kişi'), say('Gün'), say('Çalıştığı'), say('Mola'), say('Planlanan'), say('Fark')], rows: rows.slice(0, HOURS_ROWS).map((x) => [x.personName, x.workedDays, hoursText(x.activeMinutes), hoursText(x.breakMinutes), hoursText(x.plannedMinutes), signedHours(x.differenceMinutes)]) },
    rowCount: rows.length,
    sources,
    data,
  };
};
const HOURS_ROWS = 50;

const LABOR_EFFECT = {
  hours: 'Çalışma süresinin etkisi', rate: 'Saat ücretinin etkisi', started: 'Bu dönemde çalışmaya başlayanlar', absent: 'Bu dönemde hiç çalışmayanlar',
  rateGap: 'Ücreti girilmemiş günlerin etkisi', hidden: 'Ücretini göremediğiniz kişiler',
};

/** Kişi adı ve ücreti yazılmaz; ayrıntı Personel maliyeti sayfasındadır. */
const laborCost: Run = async (kit, ctx) => {
  const { from, to, running } = ctx.period;
  if (spanDays(ctx.period) > MAX_REPORT_DAYS) return refuse(say('Personel maliyeti en fazla {n} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { n: MAX_REPORT_DAYS }));
  const previous = profitWhyRange(from, to, 'previous');
  const span = rangeText(previous);
  // Ciro ayrı bir bağlantı grubudur; izinsiz bağlantıya oranı da verilmez.
  const sales = !ctx.categories.length || ctx.categories.includes('SALES');
  const sources = [{ label: say('Personel maliyeti'), path: '/panel/personel-maliyeti' }];
  const note = running ? say('Bugün henüz bitmedi; açık giriş-çıkış kayıtları şu ana kadar sayıldı.') : undefined;
  return kit.collect([say('Konu'), say('Önce'), say('Şimdi'), say('Fark')], sources, { idle: 'finance', range: { from: previous.from, to }, note }, async (s, fmt) => {
    // Personel maliyeti raporu arşivdeki şubeleri okumaz.
    if (!ctx.branches.some((b) => b.active && (!s.q.businessId || b.businessId === s.q.businessId))) return { text: say('arşivdeki şubenin personel maliyeti raporda yok.'), rows: [], data: { archived: true } };
    const w = await kit.laborCost(s, previous);
    const { before, after, diff } = w;
    const ratio = sales ? { before: before.ratio, after: after.ratio } : { before: null, after: null };
    const data = { cost: after.cost, previousCost: before.cost, diff, previousFrom: previous.from, previousTo: previous.to, minutes: after.minutes, previousMinutes: before.minutes, ratioPct: ratio.after, previousRatioPct: ratio.before, effects: w.effects, missingRates: w.missing };
    if (!after.minutes && !before.minutes) return { text: say('bu dönemde ve karşılaştırılan dönemde ({span}) giriş-çıkış kaydı yok.', { span }), rows: [], data };
    const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
    const pct = before.cost > 0 ? change(after.cost, before.cost) : null;
    const head = { after: fmt(after.cost), before: fmt(before.cost), span, diff: fmt(Math.abs(diff)), pct: pct === null ? '' : ` (${signedPct(pct)})` };
    const share = (n: number | null) => (n === null ? '—' : pctText(n));
    const hourly = (c: { cost: number; minutes: number }) => (c.minutes ? fmt(hourlyCost(c)) : '—');
    return {
      text: [
        say(diff < 0 ? 'Personel maliyeti {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} azaldı{pct}.' : diff > 0 ? 'Personel maliyeti {after}. Karşılaştırılan dönemde ({span}) {before} idi, {diff} arttı{pct}.' : 'Personel maliyeti {after}. Karşılaştırılan dönemde de ({span}) aynıydı.', head),
        ...(ratio.after === null ? [] : [ratio.before === null ? say('Ciroya oranı {oran}.', { oran: pctText(ratio.after) }) : say('Ciroya oranı {oran}; önce {eski} idi.', { oran: pctText(ratio.after), eski: pctText(ratio.before) })]),
        ...w.effects.map((e) => `${say(LABOR_EFFECT[e.key])}: ${signed(e.effect)}.`),
        ...(w.missing ? [say('{n} kişinin ücreti girilmediği için maliyeti hesapta yok.', { n: nf(w.missing) })] : []),
      ].join(' '),
      rows: [
        [say('Personel maliyeti'), fmt(before.cost), fmt(after.cost), signed(diff)],
        [say('Çalışılan süre'), hoursText(before.minutes), hoursText(after.minutes), signedHours(after.minutes - before.minutes)],
        [say('Saat başı maliyet'), hourly(before), hourly(after), before.minutes && after.minutes ? signed(hourlyCost(after) - hourlyCost(before)) : '—'],
        ...(sales ? [[say('Ciroya oranı'), share(ratio.before), share(ratio.after), '—']] : []),
        ...w.effects.map((e): Cell[] => [say(LABOR_EFFECT[e.key]), '—', '—', signed(e.effect)]),
      ],
      data,
    };
  });
};

// ---- Operasyon ----

const STOCK_EFFECT = {
  purchase: 'Alış ve giriş', sale: 'Satışta kullanılan', waste: 'Zayi', count: 'Sayım düzeltmesi', transfer: 'Transfer', production: 'Üretim', adjustment: 'Açılış ve elle düzeltme',
  price: 'Alış fiyatının değişmesi', costGap: 'Fiyatı sonradan girilen ya da silinen ürünler',
};
const STOCK_PRODUCTS = 5;

/** Miktar değişimi dönem sonundaki alış fiyatıyla yazılır; alış faturalarının toplamı değildir. */
const stockValue: Run = async (kit, ctx) => {
  if (spanDays(ctx.period) > MAX_REPORT_DAYS) return refuse(say('Stok değeri en fazla {n} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.', { n: MAX_REPORT_DAYS }));
  const only = ctx.branches.length === 1 ? ctx.branches[0].id : undefined;
  const sources = [{ label: say('Stok durumu'), path: `/panel/stok/durum${only ? `?sube=${only}` : ''}` }];
  return kit.collect([say('Konu'), say('Tutar')], sources, { idle: 'stock' }, async (s, fmt) => {
    // Stok durumu arşivdeki şubeleri okumaz.
    const live = ctx.branches.filter((b) => b.active && (!s.q.businessId || b.businessId === s.q.businessId));
    if (!live.length) return { text: say('arşivdeki şubenin stok değeri okunmaz.'), rows: [], data: { archived: true } };
    const { before: day, why: w } = await kit.stockValue([...new Set(live.map((b) => b.businessId))], s.q.branchId);
    const data = { value: w.after, previousValue: w.before, diff: w.diff, previousDay: day, effects: w.effects, unpricedProducts: w.unpriced };
    const missing = w.unpriced ? [say('{n} ürünün alış fiyatı olmadığı için değeri hesapta yok.', { n: nf(w.unpriced) })] : [];
    if (!w.after && !w.before && !w.effects.length) return { text: [say('fiyatı girilmiş stok yok.'), ...missing].join(' '), rows: [], data };
    const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
    const pct = w.before > 0 ? change(w.after, w.before) : null;
    const head = { after: fmt(w.after), before: fmt(w.before), gun: dayText(day), diff: fmt(Math.abs(w.diff)), pct: pct === null ? '' : ` (${signedPct(pct)})` };
    const running = ctx.period.running;
    const products = w.products.items.slice(0, STOCK_PRODUCTS);
    return {
      text: [
        say(running ? 'Stok değeri şu anda {after}.' : 'Dönem sonunda stok değeri {after}.', head),
        say(w.diff < 0 ? '{gun} gün sonunda {before} idi, {diff} azaldı{pct}.' : w.diff > 0 ? '{gun} gün sonunda {before} idi, {diff} arttı{pct}.' : '{gun} gün sonunda da aynıydı.', head),
        ...w.effects.map((e) => `${say(STOCK_EFFECT[e.key])}: ${signed(e.effect)}.`),
        ...missing,
      ].join(' '),
      rows: [
        [say('{gun} gün sonu', head), fmt(w.before)],
        ...w.effects.map((e): Cell[] => [say(STOCK_EFFECT[e.key]), signed(e.effect)]),
        [running ? say('Bugün') : say('Dönem sonu'), fmt(w.after)],
        ...products.map((p): Cell[] => [say('En çok değişen: {urun}', { urun: p.productName }), signed(p.diff)]),
      ],
      data,
    };
  });
};

const SAVING_PRODUCTS = 10;

const purchaseSavings: Run = async (kit, ctx) => {
  if (spanDays(ctx.period) > MAX_REPORT_DAYS) return refuse(say('Alış kıyası en fazla {n} günlük dönem okur. Örneğin "geçen ay" ya da "son 90 gün" yazabilirsiniz.', { n: MAX_REPORT_DAYS }));
  const only = ctx.branches.length === 1 ? ctx.branches[0] : undefined;
  const sources = [{ label: say('Satın alma'), path: `/panel/stok/satin-alma${only ? `?isletme=${only.businessId}&sube=${only.id}` : ''}` }];
  const note = say('Kalite, teslim ve en az sipariş farkı hesapta yoktur.');
  return kit.collect([say('Ürün'), say('Aldığınız'), say('Daha ucuzu'), say('Fark')], sources, { idle: 'stock', rows: SAVING_PRODUCTS, note }, async (s, fmt) => {
    const r = await kit.purchaseSavings(s);
    const items = r.items.slice(0, SAVING_PRODUCTS);
    const data = { compared: r.compared, saving: r.saving, products: items.map((i) => ({ product: i.product.name, saving: i.saving, purchases: i.lines, supplier: i.example.supplierName, price: i.example.cost, cheaperSupplier: i.example.alternative.supplierName, cheaperPrice: i.example.alternative.cost, unit: i.unit })), withoutSupplier: r.unknownSupplier };
    const missing = r.unknownSupplier ? [say('{n} alış satırında tedarikçi yazılmadığı için kıyaslanmadı.', { n: nf(r.unknownSupplier) })] : [];
    if (!r.compared) return { text: [say('alışlarla kıyaslanacak başka tedarikçi fiyatı yok.'), ...missing].join(' '), rows: [], data };
    if (!r.saving) return { text: [say('{compared} tutarındaki alış kıyaslandı; daha ucuz tedarikçi bulunmadı.', { compared: fmt(r.compared) }), ...missing].join(' '), rows: [], data };
    const count = r.items.length + r.rest.count;
    const price = (cost: number, unit: string, supplier: string) => `${supplier} · ${fmt(cost)} / ${unit}`;
    return {
      text: [
        say('Başka tedarikçiden alınsaydı {saving} daha az ödenirdi; {compared} tutarındaki alış kıyaslandı.', { saving: fmt(r.saving), compared: fmt(r.compared) }),
        say('En çok fark eden ürün: {urun} ({tutar}).', { urun: items[0].product.name, tutar: fmt(items[0].saving) }),
        ...(count > items.length ? [say('Tabloda farkı en yüksek {n} ürün var; toplam {count} ürün.', { n: nf(items.length), count: nf(count) })] : []),
        ...missing,
      ].join(' '),
      rows: items.map((i): Cell[] => [i.product.name, price(i.example.cost, i.unit, i.example.supplierName), price(i.example.alternative.cost, i.unit, i.example.alternative.supplierName), fmt(i.saving)]),
      data,
    };
  });
};

/** Günün net cirosu, önceki haftanın aynı gününden bu yüzde kadar ayrılırsa sapma sayılır. */
const DEVIATION_PCT = 30;
const weeklyDeviations: Run = (kit, ctx) => {
  const { period } = ctx;
  const before = { from: addDays(period.from, -7), to: addDays(period.to, -7) };
  const sources = [kit.link(say('Gün defteri'), 'ledger'), kit.link(say('Gün defteri · Önceki hafta'), 'ledger', {}, before)];
  const note = period.running ? say('Bugün henüz bitmediği için sapma sayılmaz; haftalık tutarlar gün sonunda değişebilir.') : undefined;
  return kit.collect([say('Gün'), say('Net ciro'), say('Önceki hafta aynı gün'), say('Değişim'), say('İptal'), say('İndirim'), say('Silinen')], sources, { range: { from: before.from, to: period.to }, note }, async (s, fmt) => {
    const [now, old] = [await kit.report('ledger', s.q), await kit.report('ledger', s.q, before)];
    const of = (r: ReportResult, day: string) => {
      const x = r.rows.find((y) => y.day === day);
      return { net: num(x?.net), receipts: num(x?.receipts), cancelled: num(x?.cancelled), discount: num(x?.discount), removed: num(x?.removed) + num(x?.waste) };
    };
    const days = daysOf(period).map((day) => {
      const [a, b] = [of(now, day), of(old, addDays(day, -7))];
      const changePct = b.net > 0 ? change(a.net, b.net) : null;
      const open = period.running && day === period.to;
      return { day, ...a, previousNet: b.net, previousReceipts: b.receipts, changePct, deviates: !open && (changePct === null ? a.net > 0 : Math.abs(changePct) >= DEVIATION_PCT) };
    });
    const total = (r: ReportResult) => ({ net: num(r.totals?.net), cancelled: num(r.totals?.cancelled), discount: num(r.totals?.discount), removed: num(r.totals?.removed) + num(r.totals?.waste) });
    const [t, p] = [total(now), total(old)];
    const data = { ...t, previous: p, previousFrom: before.from, previousTo: before.to, deviationPct: DEVIATION_PCT, days };
    if (!now.rows.length && !old.rows.length) return { text: say('bu hafta da önceki hafta da kayıtlı satış yok.'), rows: [], data };
    const off = days.filter((d) => d.deviates);
    const versus = (label: string, a: number, b: number) => {
      const pct = b > 0 ? change(a, b) : null;
      return say('{label} {a} (önceki hafta {b}{part})', { label, a: fmt(a), b: fmt(b), part: pct === null ? '' : `, ${signedPct(pct)}` });
    };
    return {
      text: `${off.length ? say('{count} günde net ciro önceki haftanın aynı gününden en az {DEVIATION_PCT} ayrıldı ya da karşılaştırılacak satış yoktu: {off}.', { count: nf(off.length), DEVIATION_PCT: pctText(DEVIATION_PCT), off: off.map((d) => `${dayText(d.day)} ${d.changePct === null ? say('{net} (önceki hafta satış yok)', { net: fmt(d.net) }) : signedPct(d.changePct)}`).join(', ') }) : say('Hiçbir günün net cirosu önceki haftanın aynı gününden {DEVIATION_PCT} ayrılmadı.', { DEVIATION_PCT: pctText(DEVIATION_PCT) })} ` +
        `${versus(say('Net ciro'), t.net, p.net)}; ${versus(inline(say('İptal')), t.cancelled, p.cancelled)}; ${versus(inline(say('İndirim')), t.discount, p.discount)}; ${versus(say('silinen ürün'), t.removed, p.removed)}.`,
      rows: days.map((d) => [dayText(d.day), d.receipts || d.net ? fmt(d.net) : say('Satış yok'), d.previousReceipts || d.previousNet ? fmt(d.previousNet) : say('Satış yok'), d.changePct === null ? '—' : signedPct(d.changePct), fmt(d.cancelled), fmt(d.discount), fmt(d.removed)]),
      data,
    };
  });
};

// ---- Veri alanları: seçenek, paket servis, masa, müşteri ----

const optionSales: Run = (kit) => {
  return kit.collect([say('Seçim grubu'), say('Seçenek'), say('Adet'), say('Grup içi pay'), say('Ek ciro')], [kit.link(say('Seçenek satışları'), 'option-sales')], { rows: 30 }, async (s, fmt) => {
    const r = await kit.report('option-sales', s.q);
    const list = r.rows.map((x) => ({ group: String(x.group), option: String(x.option), quantity: num(x.quantity), sharePct: num(x.share), extra: num(x.extra) }))
      .sort((a, b) => b.quantity - a.quantity || b.extra - a.extra || a.option.localeCompare(b.option, 'tr'));
    const data = { quantity: num(r.totals?.quantity), extra: num(r.totals?.extra), options: list.slice(0, PRODUCTS) };
    if (!list.length) return { text: say('seçenekli satış kaydı yok. Yalnız satış ekranında seçilen seçenekler sayılır.'), rows: [], data };
    const [top] = list;
    return {
      text: say('En çok seçilen {option} ({group}): {quantity} adet. Toplam {quantity2} seçim, seçeneklerden ek ciro {extra}. Yalnız satış ekranında seçilenler sayılır.', { option: top.option, group: top.group, quantity: nf(top.quantity), quantity2: nf(data.quantity), extra: fmt(data.extra) }),
      rows: list.map((x) => [x.group, x.option, x.quantity, pctText(x.sharePct), fmt(x.extra)]),
      data,
    };
  });
};

const deliverySales: Run = (kit) =>
  kit.collect([say('Platform ya da kanal'), say('Tür'), say('Fiş'), say('Ciro'), say('Tahmini komisyon'), say('Komisyon sonrası')], [kit.link(say('Satış kanalları'), 'channels')], {}, async (s, fmt) => {
    const r = await kit.report('channels', s.q);
    const of = (group: string) => r.rows.find((x) => x.group === group);
    const [market, own] = [of('market'), of('own')];
    // Oranı girilmiş kendi kanalın satırında masa ve gel-al da vardır; burada yalnız paketi sayılır.
    const sold = (r.sections?.[0]?.rows ?? []).map((x: Record<string, unknown>): Record<string, unknown> => ('deliveryNet' in x ? { ...x, receipts: x.deliveryReceipts, net: x.deliveryNet, commission: x.deliveryCommission, after: x.deliveryAfter, channel: true } : { ...x, channel: false }));
    const mine = sold.filter((x) => x.channel);
    const channels = { net: mine.reduce((a, x) => a + num(x.net), 0), receipts: mine.reduce((a, x) => a + num(x.receipts), 0) };
    const [net, receipts, all] = [num(market?.net) + num(own?.net) + channels.net, num(market?.receipts) + num(own?.receipts) + channels.receipts, num(r.totals?.net)];
    const platforms = sold.filter((x) => num(x.receipts) || num(x.net))
      .map((x) => ({ label: String(x.label), type: String(x.type), receipts: num(x.receipts), net: num(x.net), commission: x.after === null ? null : num(x.commission), after: x.after === null ? null : num(x.after) }));
    const sharePct = all > 0 ? Math.round((net / all) * 1000) / 10 : null;
    const data = { net, receipts, sharePct, marketplace: { net: num(market?.net), receipts: num(market?.receipts) }, own: { net: num(own?.net), receipts: num(own?.receipts) }, ...(channels.receipts || channels.net ? { channels } : {}), platforms };
    if (!platforms.length) return { text: say('paket servis satışı yok.'), rows: [], data };
    const missing = platforms.some((x) => x.after === null) ? ' ' + say('Komisyon oranı girilmemiş platformun komisyonu hesaplanmadı.') : '';
    return {
      text: say(data.channels
        ? 'Paket servis cirosu {net}, {receipts} fiş{part}. Pazaryeri {num}, komisyonsuz {num2}, kendi kanallarınız {num3}.{missing}'
        : 'Paket servis cirosu {net}, {receipts} fiş{part}. Pazaryeri {num}, komisyonsuz {num2}.{missing}', {
        net: fmt(net), receipts: nf(receipts), part: sharePct === null ? '' : say('; cironun {sharePct} kadarı', { sharePct: pctText(sharePct) }), num: fmt(num(market?.net)), num2: fmt(num(own?.net)), num3: fmt(channels.net), missing,
      }),
      rows: platforms.map((x) => [say(x.label), say(x.type), x.receipts, fmt(x.net), x.commission === null ? '—' : fmt(x.commission), x.after === null ? '—' : fmt(x.after)]),
      data,
    };
  });

const LATEST = 15;
const stampText = (v: unknown) => (v ? `${dayText(String(v).slice(0, 10))} ${String(v).slice(11, 16)}` : '—');
const tableHistory: Run = (kit) =>
  kit.collect([say('Masa'), say('Şube'), say('Kapanış'), say('Süre'), say('Kişi'), say('Tutar'), say('Durum')], [kit.link(say('Masa geçmişi'), 'table-history')], {}, async (s, fmt) => {
    const r = await kit.report('table-history', { ...s.q, limit: LATEST });
    const card = (key: string) => r.cards?.find((c) => c.key === key)?.value;
    const [count, receipts, net, guests, minutes] = [num(r.count), num(card('receipts')), num(card('net')), num(card('guests')), card('minutes')];
    const latest = r.rows.slice(0, LATEST).map((x) => ({ table: String(x.table), branch: String(x.branch), closed: x.closed as string | null, minutes: x.minutes === null ? null : num(x.minutes), guests: x.guests === null ? null : num(x.guests), total: num(x.total), status: String(x.status) }));
    const data = { count, receipts, net, guests, avgMinutes: minutes ?? null, latest };
    if (!count) return { text: say('masalı adisyon kaydı yok.'), rows: [], data };
    return {
      text: say('{count} masalı adisyon; kapanan {receipts}, ciro {net}, {guests} kişi{part}.{part2}', { count: nf(count), receipts: nf(receipts), net: fmt(net), guests: nf(guests), part: minutes === null || minutes === undefined ? '' : say(', ortalama oturma {num}', { num: hoursText(num(minutes)) }), part2: count > latest.length ? ' ' + say('Tabloda en son {LATEST} adisyon gösteriliyor.', { LATEST }) : '' }),
      rows: latest.map((x) => [x.table, x.branch, stampText(x.closed), x.minutes === null ? '—' : hoursText(x.minutes), x.guests ?? '—', fmt(x.total), say(x.status)]),
      data,
    };
  });

const LOYALTY_KINDS = { EARN: 'Kazanım', REDEEM: 'Kullanım', ADJUST: 'Düzeltme', EXPIRE: 'Süresi dolan' } as const;
const LOYALTY_BUSINESSES = 10;
/** Yalnız okuyan hareket listesi kullanılır: sadakat raporu açılınca süresi dolan bakiyeleri işler. */
const customerTransactions: Run = async (kit, ctx) => {
  const { from, to } = ctx.period;
  const businesses = [...new Map(ctx.branches.map((b) => [b.businessId, b])).values()];
  const counts = { EARN: 0, REDEEM: 0, ADJUST: 0, EXPIRE: 0 };
  const items: { at: Date; row: Cell[] }[] = [];
  for (const b of businesses.slice(0, LOYALTY_BUSINESSES)) {
    const q = { businessId: b.businessId, from, to, ...(ctx.branch ? { branchId: ctx.branch.id } : {}) };
    const list = await kit.loyalty({ ...q, limit: LATEST });
    if (!list.total) continue;
    for (const kind of Object.keys(counts) as (keyof typeof counts)[]) counts[kind] += (await kit.loyalty({ ...q, kind, limit: 1 })).total;
    for (const t of list.items) {
      const at = new Date(t.createdAt);
      const when = at.toLocaleString(answerLocale(), { timeZone: b.tz, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      items.push({ at, row: [when, t.memberName ?? '—', say(LOYALTY_KINDS[t.kind as keyof typeof LOYALTY_KINDS]) + (t.reversed ? ' ' + say('(geri alındı)') : ''), t.points, t.amount === null ? '—' : money(t.amount, b.currency), t.branchName ?? '—'] });
    }
  }
  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  const sources = [{ label: say('Sadakat hareketleri'), path: '/panel/sadakat/hareketler' }];
  const more = businesses.length > LOYALTY_BUSINESSES ? ' ' + say('İlk {LOYALTY_BUSINESSES} işletme okundu; diğerleri için işletmenin adını yazın.', { LOYALTY_BUSINESSES }) : '';
  const data = { from, to, total, earned: counts.EARN, redeemed: counts.REDEEM, adjusted: counts.ADJUST, expired: counts.EXPIRE };
  if (!total) return { text: say('{when}: müşterilerin sadakat işlemi yok.{more}', { when: ctx.when, more }), sources, data };
  items.sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    text: say('{when}: {total} sadakat işlemi: {part}. Geri alınan işlemler de sayılır.{part2}{more}', { when: ctx.when, total: nf(total), part: (Object.keys(counts) as (keyof typeof counts)[]).filter((k) => counts[k]).map((k) => `${nf(counts[k])} ${inline(say(LOYALTY_KINDS[k]))}`).join(', '), part2: total > LATEST ? ' ' + say('Tabloda en son {LATEST} işlem gösteriliyor.', { LATEST }) : '', more }),
    table: { columns: [say('Zaman'), say('Müşteri'), say('İşlem'), say('Puan'), say('Tutar'), say('Şube')], rows: items.slice(0, LATEST).map((x) => x.row) },
    rowCount: total,
    sources,
    data,
  };
};

// ---- Mobil uygulama ----

/** Bir yanıtta en çok bu kadar işletmenin uygulaması okunur. */
const APP_BUSINESSES = 10;
interface AppBusiness { id: string; name: string; tz: string; money: (minor: number) => string }

/**
 * Uygulama raporu işletmenindir: üye, kurulum ve ödeme şubelere ayrılmaz. Şube adı yazılırsa ya da
 * kişi işletmenin yalnız bazı şubelerini görüyorsa, panelde olduğu gibi, rakam verilmez.
 */
const overApps = (run: (tx: Tx, b: AppBusiness, ctx: Ctx) => Promise<Part>, columns: string[]): Run => async (kit, ctx) => {
  const refuse = (text: string): Answer => ({ text, sources: [], denied: true });
  if (ctx.branch) return refuse(say('Mobil uygulama sayıları şubelere ayrılmaz; şube adı yazmadan, işletmenin tamamı için sorabilirsiniz.'));
  const ids = [...new Set(ctx.branches.map((b) => b.businessId))].filter((id) => ctx.access.coversBusiness('LOYALTY_MANAGE', id));
  if (!ids.length) return refuse(say('Mobil uygulama sayılarını görmek için işletmenin tamamında sadakat yetkisi gerekir.'));
  const shown = ids.slice(0, APP_BUSINESSES);
  const parts = await kit.read(async (tx) => {
    const found = await tx.business.findMany({ where: { id: { in: shown } }, select: { id: true, name: true, timezone: true, currency: true }, orderBy: { name: 'asc' } });
    const out: { name: string; currency: string; part: Part }[] = [];
    for (const b of found) out.push({ name: b.name, currency: b.currency, part: await run(tx, { id: b.id, name: b.name, tz: b.timezone, money: (minor) => money(minor, b.currency) }, ctx) });
    return out;
  });
  const many = parts.length > 1;
  const rows = parts.flatMap((p) => p.part.rows);
  return {
    text: `${ctx.when}: ${parts.map((p) => (many ? `${p.name}: ` : '') + p.part.text).join(' ')}${ids.length > shown.length ? ' ' + say('İlk {APP_BUSINESSES} işletme okundu; diğerleri için işletmenin adını yazın.', { APP_BUSINESSES }) : ''}`,
    table: rows.length ? { columns: columns.map((c) => say(c)), rows } : undefined,
    sources: [{ label: say('Mobil uygulama raporu'), path: '/panel/sadakat/mobil-uygulama' }],
    data: { from: ctx.period.from, to: ctx.period.to, unit: 'minor', results: parts.map((p) => ({ business: p.name, currency: p.currency, ...p.part.data })) },
  };
};

const appUsage = overApps(async (tx, b, ctx) => {
  const { from, to, previous } = ctx.period;
  const { inAppOrders: orders, inAppSales, inAppRefunds, newUsers, installs } = sumFigures(await dailyFigures(tx, b.id, b.tz, from, to));
  const used = (await activeMembers(tx, b.id, from, to)).get('all') ?? 0;
  const before = (await activeMembers(tx, b.id, previous.from, previous.to)).get('all') ?? 0;
  const sales = inAppSales - inAppRefunds;
  const any = used || orders || installs || sales;
  return {
    text: any
      ? say('mobil uygulamayı {used} üye kullandı (önceki dönem {before}); {newUsers} yeni kullanıcı, {installs} bildirim açan kurulum. Uygulamadan {orders} sipariş, iadesi düşülmüş satış {sales}.', { used: nf(used), before: nf(before), newUsers: nf(newUsers), installs: nf(installs), orders: nf(orders), sales: b.money(sales) })
      : say('mobil uygulama kullanımı yok.'),
    rows: any ? [[b.name, used, before, newUsers, installs, orders, b.money(sales)]] : [],
    data: { activeMembers: used, previousActiveMembers: before, newUsers, installs, orders, sales },
  };
}, ['İşletme', 'Kullanan üye', 'Önceki dönem', 'Yeni kullanıcı', 'Uygulama kurulumu', 'Sipariş', 'Satış']);

const appPayments = overApps(async (tx, b, ctx) => {
  const p = await paymentSummary(tx, b.id, b.tz, ctx.period.from, ctx.period.to);
  const any = p.count || p.refunds || p.pendingRefunds;
  return {
    text: any
      ? say('uygulamadan {count} ödeme, {total} ({payers} üye). İade {refundTotal}, kalan {net}.{part}', { count: nf(p.count), total: b.money(p.total), payers: nf(p.payers), refundTotal: b.money(p.refundTotal), net: b.money(p.net), part: p.pendingRefunds ? ' ' + say('Bankadan sonucu beklenen {pendingRefunds} iade ({pendingRefundTotal}) düşülmedi.', { pendingRefunds: nf(p.pendingRefunds), pendingRefundTotal: b.money(p.pendingRefundTotal) }) : '' })
      : say('uygulamadan alınan ödeme yok.'),
    rows: any ? [[b.name, p.count, p.payers, b.money(p.total), p.refunds, b.money(p.refundTotal), b.money(p.net)]] : [],
    data: { ...p },
  };
}, ['İşletme', 'Ödeme', 'Ödeyen üye', 'Tutar', 'İade', 'İade tutarı', 'Kalan']);

const APP_PRODUCTS = 15;
const appProductSales = overApps(async (tx, b, ctx) => {
  const products = await appProducts(tx, b.id, b.tz, ctx.period.from, ctx.period.to);
  const list = products.slice(0, APP_PRODUCTS);
  return {
    text: list.length
      ? say('mobil uygulamadan en çok satılan: {list}. İadeler düşüldü.{part}', { list: list.slice(0, TOP).map((p) => say('{product} ({quantity} adet)', { product: p.product, quantity: nf(p.quantity) })).join(', '), part: products.length > list.length ? ' ' + say('Tabloda ilk {APP_PRODUCTS} ürün gösteriliyor.', { APP_PRODUCTS }) : '' })
      : say('uygulamadan satılan ürün yok.'),
    rows: list.map((p): Cell[] => [b.name, p.product, p.quantity, b.money(p.revenue)]),
    data: { products: list },
  };
}, ['İşletme', 'Ürün', 'Adet', 'Satış tutarı']);

// ---- Kadro ve satın alma ----

/** Yalnız raporun toplu sayıları: gizlenen küçük grup burada da gizlidir. */
const staffDemographics: Run = async (kit, ctx) => {
  const r = await kit.report('staff-demographics', ctx.branch ? { branchId: ctx.branch.id } : ctx.business ? { businessId: ctx.business.id } : {});
  const total = r.cards?.find((x) => x.key === 'total')?.value ?? 0;
  const groups = r.rows.map((x) => ({ dimension: String(x.dimension), group: String(x.group), count: x.count === null ? null : num(x.count), sharePct: x.share === null ? null : num(x.share) }));
  // Rapor satış iznini de ister; o iznin olmadığı şube sayılmaz.
  const left = ctx.branches.filter((b) => !ctx.access.coversBranch('SALES_VIEW', { id: b.id, businessId: b.businessId })).length;
  return {
    text: `${ctx.when}: ` + (groups.length
      ? say('{part} personel; yaş bandı, cinsiyet, medeni durum, eğitim, kıdem ve rol dağılımı tabloda. 3 kişiden az olan gruplar gizlidir.', { part: typeof total === 'number' ? nf(total) : total })
      : total === 0 ? say('etkin personel yok.') : say('bu kapsamda 3 kişiden az personel var; gizlilik için dağılım gösterilmez.')) +
      (left ? ' ' + say('Satışını göremediğiniz {left} şube sayılmadı.', { left: nf(left) }) : ''),
    table: groups.length ? { columns: [say('Boyut'), say('Grup'), say('Kişi'), say('Pay')], rows: groups.map((g) => [groupName(currentLanguage(), g.dimension), groupName(currentLanguage(), g.group), g.count ?? say('Gizli'), g.sharePct === null ? say('Gizli') : pctText(g.sharePct)]) } : undefined,
    sources: [kit.link(say('Personel demografisi'), 'staff-demographics')],
    data: { groups },
  };
};

const BUYERS = 30;
/** Mal girişini kaydeden ve satın alma siparişini açan kişi. Siparişin teslimi de mal girişidir: iki tutar toplanmaz. */
const staffPurchases: Run = (kit, ctx) => {
  const sources = [{ label: say('Mal girişleri'), path: '/panel/stok/giris' }, { label: say('Satın alma'), path: '/panel/stok/satin-alma' }];
  return kit.collect([say('Kişi'), say('Mal girişi'), say('Giriş tutarı'), say('Satın alma siparişi'), say('Sipariş tutarı')], sources, { idle: 'purchase', rows: BUYERS }, async (s, fmt) => {
    const ids = ctx.branches.filter((b) => !s.q.businessId || b.businessId === s.q.businessId).map((b) => b.id);
    const inRange = (col: string) => Prisma.sql`branch_id = ANY(${ids}::uuid[]) AND ${Prisma.raw(col)} BETWEEN ${ctx.period.from}::date AND ${ctx.period.to}::date`;
    const people = await kit.read((tx) => tx.$queryRaw<{ name: string; entries: number; entered: number; orders: number; ordered: number }[]>(Prisma.sql`
      SELECT MAX(name) AS name, COUNT(*) FILTER (WHERE kind = 'E')::int AS entries, COALESCE(SUM(amount) FILTER (WHERE kind = 'E'), 0)::float8 AS entered,
        COUNT(*) FILTER (WHERE kind = 'O')::int AS orders, COALESCE(SUM(amount) FILTER (WHERE kind = 'O'), 0)::float8 AS ordered
      FROM (
        SELECT 'E' AS kind, created_by_id AS person, created_by_name AS name, total_amount AS amount FROM stock_entries WHERE ${inRange('entry_date')} AND status = 'ACTIVE'
        UNION ALL SELECT 'O', created_by_id, created_by_name, total_amount FROM purchase_orders WHERE ${inRange('order_date')} AND status NOT IN ('DRAFT', 'CANCELLED')
      ) x GROUP BY COALESCE(person::text, name) ORDER BY entered DESC, ordered DESC, name`));
    const sum = (k: 'entries' | 'entered' | 'orders' | 'ordered') => people.reduce((a, p) => a + p[k], 0);
    const totals = { entries: sum('entries'), entered: sum('entered'), orders: sum('orders'), ordered: sum('ordered') };
    return {
      text: people.length
        ? say('{count} kişi: {entries} mal girişi, {entered}; {orders} satın alma siparişi, {ordered}. Siparişin teslimi mal girişine de yazılır, iki tutar toplanmaz. Fiyatı girilmeyen ürün tutara girmez.', { count: nf(people.length), entries: nf(totals.entries), entered: fmt(totals.entered), orders: nf(totals.orders), ordered: fmt(totals.ordered) })
        : say('mal girişi ya da satın alma siparişi yok.'),
      rows: people.map((p) => [p.name, p.entries, fmt(p.entered), p.orders, fmt(p.ordered)]),
      data: totals,
    };
  });
};

// ---- Menü önerileri ----

/** Bir ürün, ürün başına ortalama adedin bu payından az sattıysa az satan sayılır. */
const LOW_SALES = 0.5;
/** Ortalamanın anlamlı olması için gereken en az ürün. */
const MIN_PRODUCTS = 3;
/** Marjı menünün ortalamasından bu kadar puan aşağıda olan ürün düşük marjlıdır. */
const LOW_MARGIN_POINTS = 10;
const SUGGESTIONS = 20;
const NO_MARGIN: Record<string, string> = {
  NO_PERMISSION: 'Marj önerisi verilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.',
  STOCK_OFF: 'Marj önerisi verilmedi: Stok modülü kapalı.',
  MIXED_CURRENCY: 'Marj önerisi verilmedi: maliyet ve satışın para birimi farklı.',
};
/** Kural: önerinin nedeni ve sayıları satırdadır. Maliyeti eksik ürünün marjı bilinmez; marj önerisine girmez, yalnız sayısı söylenir. */
const menuSuggestions: Run = (kit, ctx) => {
  // Maliyet stok verisidir: dış bağlantıya yalnız o grup izinliyse verilir.
  const allowed = !ctx.categories.length || ctx.categories.includes('OPERATIONS');
  const params = { groupBy: 'product', ...(allowed ? { cost: 'yes' as const } : {}) };
  return kit.collect([say('Ürün'), say('Gerekçe'), say('Öneri'), say('Adet'), say('Satış tutarı'), say('Marj')], [kit.link(say('Satış sayıları'), 'sell-counts', params)], { rows: SUGGESTIONS }, async (s, fmt) => {
    const r = await kit.report('sell-counts', { ...params, ...s.q });
    const state = allowed ? (r.costInfo?.state ?? 'NO_PERMISSION') : 'CONNECTION';
    const known = state === 'OK';
    const sold = r.rows.filter((x) => num(x.quantity) > 0)
      .map((x) => ({ product: String(x.label), quantity: num(x.quantity), revenue: num(x.revenue), marginPct: known && x._costState === 'FULL' && x.margin !== null && x.margin !== undefined ? num(x.margin) : null }));
    const average = sold.length ? Math.round((sold.reduce((a, x) => a + x.quantity, 0) / sold.length) * 10) / 10 : 0;
    const totalMargin = r.totals?.margin;
    const menuMargin = known && totalMargin !== null && totalMargin !== undefined ? num(totalMargin) : null;
    const unknown = known ? sold.filter((x) => x.marginPct === null).length : sold.length;
    const list = sold.map((x) => {
      const lowSales = sold.length >= MIN_PRODUCTS && x.quantity < average * LOW_SALES;
      const lowMargin = x.marginPct !== null && (x.marginPct <= 0 || (menuMargin !== null && x.marginPct <= menuMargin - LOW_MARGIN_POINTS));
      const reasons = [
        ...(lowSales ? [say('Az satıyor: {quantity} adet, ürün başına ortalama {average}', { quantity: nf(x.quantity), average: nf(average) })] : []),
        ...(lowMargin ? [say('Marjı düşük: {marginPct}{part}', { marginPct: pctText(x.marginPct!), part: menuMargin === null ? '' : say(', menü ortalaması {menuMargin}', { menuMargin: pctText(menuMargin) }) })] : []),
      ];
      const advice = lowSales && lowMargin ? say('Menüde kalmasını gözden geçirin') : lowMargin ? say('Fiyatını ya da reçetesini gözden geçirin') : say('Öne çıkarın ya da menüdeki yerini gözden geçirin');
      return { ...x, lowSales, lowMargin, reasons, advice };
    }).filter((x) => x.reasons.length)
      .sort((a, b) => Number(b.lowSales && b.lowMargin) - Number(a.lowSales && a.lowMargin) || Number(b.lowMargin) - Number(a.lowMargin) || (a.lowMargin ? a.marginPct! - b.marginPct! : a.quantity - b.quantity) || a.product.localeCompare(b.product, 'tr'));
    const [slow, thin] = [list.filter((x) => x.lowSales).length, list.filter((x) => x.lowMargin).length];
    const data = { products: sold.length, averageQuantity: average, menuMarginPct: menuMargin, unknownCost: known ? unknown : null, costState: state, lowSalesShare: LOW_SALES, lowMarginPoints: LOW_MARGIN_POINTS, suggestions: list.slice(0, SUGGESTIONS) };
    if (!sold.length) return { text: say('kayıtlı ürün satışı yok; öneri çıkarılamıyor.'), rows: [], data };
    const margin = known
      ? unknown ? say('Maliyeti tam bilinmeyen {unknown} ürün marj önerisine girmedi.', { unknown: nf(unknown) }) : ''
      : say(NO_MARGIN[state] ?? 'Marj önerisi verilmedi: maliyet, bu bağlantının izinli grupları dışında.');
    const few = sold.length < MIN_PRODUCTS ? ' ' + say('Az satan ürün için en az {MIN_PRODUCTS} ürünün satışı gerekir.', { MIN_PRODUCTS }) : '';
    return {
      text: say('{part} Dönemde satılan {count} ürüne bakıldı; hiç satılmayan ürün bu listede yer almaz.{few}{part2}', { part: list.length ? say('{count} ürün için öneri var: {slow} az satan, {thin} düşük marjlı.', { count: nf(list.length), slow: nf(slow), thin: nf(thin) }) : say('Öneri gerektiren ürün bulunmadı.'), count: nf(sold.length), few, part2: margin ? ` ${margin}` : '' }),
      rows: list.map((x) => [x.product, x.reasons.join('. '), x.advice, x.quantity, fmt(x.revenue), x.marginPct === null ? say('Bilinmiyor') : pctText(x.marginPct)]),
      data,
    };
  });
};

export const PRESET_ANSWERS: Record<string, Run> = {
  revenue_why: revenueWhy,
  profit_why: profitWhy,
  branch_profit: branchProfit,
  break_even: breakEven,
  branch_top_products: branchTopProducts,
  branch_basket: branchBasket,
  branch_no_sales: branchNoSales,
  branch_list: branchList,
  menu_suggestions: menuSuggestions,
  option_sales: optionSales,
  delivery_sales: deliverySales,
  table_history: tableHistory,
  customer_transactions: customerTransactions,
  weekly_deviations: weeklyDeviations,
  staff_products: staffProducts,
  staff_hours: staffHours,
  labor_cost: laborCost,
  stock_value: stockValue,
  purchase_savings: purchaseSavings,
  discounts,
  cash_out: cashOut,
  daily_sales: dailySales,
  top_products: topProducts,
  app_usage: appUsage,
  app_payments: appPayments,
  app_products: appProductSales,
  staff_demographics: staffDemographics,
  staff_purchases: staffPurchases,
};
