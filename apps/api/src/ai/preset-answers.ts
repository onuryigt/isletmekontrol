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
import { normalizeTr } from './catalog';
import { change, nf, num, pctText, signedPct } from './answer-format';
import { DayRange, rangeText, spanDays } from './period';
import { money } from './business-day';
import type { TransactionQueryDto } from '../loyalty/loyalty.dto';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import { hoursText } from '../workforce/shift-issues';
import { activeMembers, appProducts, dailyFigures, paymentSummary, sumFigures } from '../mobile-app/mobile-reports';
import type { WorkingHoursService } from '../workforce/working-hours.service';
import type { Answer, Cell, CollectOpts, Ctx, Part, Scope } from './report-answers';
import type { ToolSource } from './tools';

export type ReportPermission = 'LOYALTY_MANAGE' | 'POS_REPORTS_VIEW' | 'REPORT_VIEW' | 'SALES_VIEW' | 'FINANCE_VIEW' | 'ATTENDANCE_VIEW' | 'PERSONNEL_VIEW' | 'STOCK_VIEW';

/** Aracın dayandığı izin; panel raporuyla aynı. */
export const PRESET_PERMISSION: Record<string, ReportPermission> = {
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
  return kit.collect(['Şube', 'Ürün', 'Adet', 'Satış tutarı'], [kit.link('Satış sayıları', 'sell-counts', { groupBy: 'product' })], { rows: BRANCHES * TOP }, async (s, fmt) => {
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
    if (selling.length && !limit) return { text: `${nf(selling.length)} şubenin ürünleri okunmadı; şubenin adını yazın.`, rows: [], data };
    if (!found.length) return { text: selling.length ? 'fişlerde ürün bilgisi yok; ürün dökümü çıkarılamıyor.' : 'kayıtlı satış yok.', rows: [], data };
    const more = selling.length - branches.length;
    return {
      text: `${nf(found.length)} şubede en çok satan: ${found.map((b) => `${b.branch}: ${b.products[0].product} (${nf(b.products[0].quantity)} adet)`).join('; ')}. Sıra net satış adedine göredir.` +
        (more > 0 ? ` Cirosu en yüksek ${nf(limit)} şube okundu; diğer ${nf(more)} şube için adını yazın.` : ''),
      rows: found.flatMap((b) => b.products.map((p): Cell[] => [b.branch, p.product, p.quantity, fmt(p.revenue)])),
      data,
    };
  });
};

const branchBasket: Run = (kit, ctx) => {
  const { previous, running } = ctx.period;
  const sources = [kit.link('Şube ciroları', 'branches'), kit.link('Şube ciroları · Önceki dönem', 'branches', {}, previous)];
  const note = running ? 'Bugün henüz bitmediği için ortalama gün sonunda değişebilir.' : undefined;
  return kit.collect(['Şube', 'Ortalama hesap', 'Önceki dönem', 'Değişim', 'Fiş'], sources, { range: { from: previous.from, to: ctx.period.to }, note, rows: BRANCH_ROWS }, async (s, fmt) => {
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
    if (!list.length) return { text: 'bu dönemde de önceki dönemde de kayıtlı satış yok; ortalama hesaplanamıyor.', rows: [], data };
    const span = `önceki dönemde (${rangeText(previous)})`;
    return {
      text: `${has ? `Ortalama hesap ${fmt(avg)}` : 'Kayıtlı satış yok'}; ${span} ${had ? `${fmt(previousAvg)}${data.changePct === null ? '' : ` (${signedPct(data.changePct)})`}` : 'kayıtlı satış yok, değişim hesaplanamıyor'}.${now.basis ? ` ${now.basis}.` : ''}`,
      rows: list.map((x) => [x.branch, x.avgBasket === null ? 'Satış yok' : fmt(x.avgBasket), x.previousAvgBasket === null ? 'Satış yok' : fmt(x.previousAvgBasket), x.changePct === null ? '—' : signedPct(x.changePct), x.receipts]),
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
  const sources = [kit.link('Şube gelir raporu', 'branches')];
  const data = { from: period.from, to: period.to, branches: live.length, withoutSales: idle };
  const late = period.running ? ' Satışlar kasadan geç geliyorsa liste değişebilir.' : '';
  if (!live.length) return { text: `${ctx.when}: etkin şube yok.`, sources, data };
  if (idle.length === live.length) return { text: `${ctx.when}: ${live.length > 1 ? `${nf(live.length)} şubenin hiçbirinde kapanan satış fişi yok` : 'kapanan satış fişi yok'}.${late}`, sources, data };
  if (!idle.length) return { text: `${ctx.when}: satışı olmayan şube yok; ${nf(live.length)} etkin şubenin hepsinde satış var.`, sources, data };
  return {
    text: `${ctx.when}: ${nf(live.length)} etkin şubenin ${nf(idle.length)} tanesinde kapanan satış fişi yok.${late}${idle.length > BRANCH_ROWS ? ` Tabloda ilk ${BRANCH_ROWS} şube gösteriliyor.` : ''}`,
    table: { columns: ['Şube', 'Son satış günü'], rows: idle.slice(0, BRANCH_ROWS).map((b) => [b.branch, b.lastSale ? rangeText({ from: b.lastSale, to: b.lastSale }) : `Önceki ${LAST_SALE_DAYS} günde yok`]) },
    rowCount: idle.length,
    sources,
    data,
  };
};
/** Satışı olmayan şubenin son satışı bu kadar gün geriye aranır. */
const LAST_SALE_DAYS = 60;

const branchList: Run = (kit) =>
  kit.collect(['Şube', 'Net ciro', 'Fiş', 'Pay'], [kit.link('Şube gelir raporu', 'branches')], { idle: 'finance', rows: BRANCH_ROWS }, async (s, fmt) => {
    const r = await kit.report('branches', s.q);
    const list = r.rows.map((x) => ({ branch: branchName(x), net: num(x.net), receipts: num(x.receipts), sharePct: num(x.share), sold: !!(num(x.receipts) || num(x.net)) }));
    const net = num(r.totals?.net);
    const none = !list.some((x) => x.sold);
    return {
      text: `${nf(list.length)} şube${list.length === 1 ? ` (${list[0].branch})` : ''}. ${none ? 'Bu dönemde kayıtlı satış yok.' : `Toplam net ciro ${fmt(net)}, ${nf(num(r.totals?.receipts))} fiş.`}`,
      rows: none && list.length === 1 ? [] : list.map((x) => [x.branch, x.sold ? fmt(x.net) : 'Satış yok', x.receipts, net > 0 ? pctText(x.sharePct) : '—']),
      data: { net, receipts: num(r.totals?.receipts), branches: list.map(({ sold: _sold, ...x }) => x) },
    };
  });

// ---- Satış ve ürünler ----

/** Gün defterinin okuduğu en uzun dönem. */
const LEDGER_DAYS = 92;
const daysOf = (r: DayRange) => Array.from({ length: spanDays(r) }, (_, i) => addDays(r.from, i));
const dayText = (day: string) => rangeText({ from: day, to: day });
const refuse = (text: string): Answer => ({ text, sources: [], denied: true });

const dailySales: Run = async (kit, ctx) => {
  const { period } = ctx;
  if (spanDays(period) > LEDGER_DAYS) return refuse(`Gün defteri en fazla ${LEDGER_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.`);
  const note = period.running ? 'Bugün henüz bitmedi.' : undefined;
  return kit.collect(['Gün', 'Net ciro', 'Fiş', 'İade', 'İndirim'], [kit.link('Gün defteri', 'ledger')], { note, rows: LEDGER_DAYS }, async (s, fmt) => {
    const r = await kit.report('ledger', s.q);
    const found = new Map(r.rows.map((x) => [String(x.day), x]));
    const days = daysOf(period).map((day) => {
      const x = found.get(day);
      return { day, net: num(x?.net), receipts: num(x?.receipts), returns: num(x?.returns), discount: num(x?.discount) };
    });
    const sold = days.filter((d) => d.receipts || d.net);
    const [net, receipts] = [num(r.totals?.net), num(r.totals?.receipts)];
    const data = { net, receipts, days };
    if (!sold.length) return { text: 'kayıtlı satış yok.', rows: [], data };
    // Süren gün en düşük gün sayılmaz: henüz bitmedi.
    const ended = sold.filter((d) => !period.running || d.day !== period.to);
    const best = sold.reduce((a, d) => (d.net > a.net ? d : a));
    const low = ended.length > 1 ? ended.reduce((a, d) => (d.net < a.net ? d : a)) : null;
    const empty = days.length - sold.length;
    return {
      text: `Net ciro ${fmt(net)}, ${nf(receipts)} fiş. En yüksek gün ${dayText(best.day)}: ${fmt(best.net)}.${low && low.day !== best.day ? ` En düşük gün ${dayText(low.day)}: ${fmt(low.net)}.` : ''}${empty ? ` ${nf(empty)} günde satış yok.` : ''}`,
      rows: days.map((d) => (d.receipts || d.net ? [dayText(d.day), fmt(d.net), d.receipts, fmt(d.returns), fmt(d.discount)] : [dayText(d.day), 'Satış yok', 0, '—', '—'])),
      data,
    };
  });
};

const topProducts: Run = (kit) => {
  const params = { groupBy: 'product' };
  return kit.collect(['Ürün', 'Adet', 'Satış tutarı', 'Pay'], [kit.link('Satış sayıları', 'sell-counts', params)], {}, async (s, fmt) => {
    const r = await kit.report('sell-counts', { ...params, ...s.q });
    const products = byQuantity(r);
    const revenue = num(r.totals?.revenue);
    const data = { revenue, productCount: products.length, products: products.slice(0, PRODUCTS) };
    if (!products.length) return { text: 'kayıtlı ürün satışı yok.', rows: [], data };
    const [top] = products;
    return {
      text: `En çok satan ürün ${top.product}: ${nf(top.quantity)} adet, ${fmt(top.revenue)}. ${nf(products.length)} ürün satıldı, ürün satış tutarı ${fmt(revenue)}. Sıra net satış adedine göredir.`,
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
  if (spanDays(ctx.period) > DISCOUNT_DAYS) return refuse(`İndirimler raporu en fazla ${DISCOUNT_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.`);
  const [byName, byReason] = [{ groupBy: 'name' }, { groupBy: 'reason' }];
  return kit.collect(['Dağılım', 'İndirim', 'Fiş', 'Tutar', 'Pay'], [kit.link('İndirimler', 'discounts', byName), kit.link('İndirimler · Neden', 'discounts', byReason)], { rows: 30 }, async (s, fmt) => {
    const [names, reasons] = [await kit.report('discounts', { ...byName, ...s.q }), await kit.report('discounts', { ...byReason, ...s.q })];
    const list = (r: ReportResult) => r.rows.map((x) => ({ name: String(x.label), receipts: num(x.receipts), discount: num(x.discount), sharePct: num(x.share) }));
    const [total, receipts, rate] = [num(names.totals?.discount), num(names.totals?.receipts), num(names.totals?.rate)];
    const data = { discount: total, receipts, ratePct: rate, byName: list(names).slice(0, 15), byReason: list(reasons).slice(0, 15) };
    if (!names.rows.length) return { text: 'indirimli fiş yok.', rows: [], data };
    const [top] = data.byName;
    const more = Math.max(names.rows.length, reasons.rows.length) > 15 ? ' Her dağılımın ilk 15 satırı gösteriliyor.' : '';
    return {
      text: `İndirim toplamı ${fmt(total)}, ${nf(receipts)} fişte; indirim öncesi tutarın ${pctText(rate)} kadarı. En yüksek: ${top.name} ${fmt(top.discount)}.${more}`,
      rows: [...data.byName.map((x): Cell[] => ['İndirim adı', x.name, x.receipts, fmt(x.discount), pctText(x.sharePct)]), ...data.byReason.map((x): Cell[] => ['Neden', x.name, x.receipts, fmt(x.discount), pctText(x.sharePct)])],
      data,
    };
  });
};

const CASH_OUT_KINDS: Record<string, string> = { OUT: 'Para çıkışı', DROP: 'Ara çekim', EXPENSE: 'Kasadan ödenen gider' };
/** Kasa hareketleri ekranındaki çıkışlar; gün, hareketin bağlı olduğu kasa oturumunun iş günüdür. */
const cashOut: Run = (kit, ctx) =>
  kit.collect(['Şube', 'Çıkış türü', 'Adet', 'Tutar'], [{ label: 'Kasa hareketleri', path: '/panel/satis-ekrani/kasa' }], { idle: 'till', rows: BRANCH_ROWS }, async (s, fmt) => {
    const { from, to } = ctx.period;
    const branches = ctx.branches.filter((b) => (!s.q.branchId || b.id === s.q.branchId) && (!s.q.businessId || b.businessId === s.q.businessId));
    const names = new Map(branches.map((b) => [b.id, `${b.business} · ${b.name}`]));
    const raw = await kit.read((tx) => tx.$queryRaw<{ branch: string; kind: string; n: number; amount: number }[]>(Prisma.sql`${tillOut([...names.keys()], from, to)} ORDER BY amount DESC, branch, kind`));
    const rows = raw.map((r) => ({ branch: names.get(r.branch)!, kind: CASH_OUT_KINDS[r.kind], count: r.n, amount: r.amount }));
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const byKind = Object.values(CASH_OUT_KINDS).map((kind) => ({ kind, amount: rows.filter((r) => r.kind === kind).reduce((a, r) => a + r.amount, 0) })).filter((k) => k.amount);
    const data = { total, byKind, rows };
    if (!rows.length) return { text: 'kasadan para çıkışı kaydı yok.', rows: [], data };
    return {
      text: `Kasadan çıkan para ${fmt(total)} (${byKind.map((k) => `${k.kind.toLocaleLowerCase('tr')} ${fmt(k.amount)}`).join(', ')}). Nakit iadeler ve ödenen bahşişler bu toplama girmez.`,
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
  if (ctx.person.length && !named.length) return refuse(NO_PERSON);
  if (named.length > 1) return refuse(MANY_PEOPLE);
  if (named.length) {
    const refs = [...new Set(people.filter((p) => sameName(p.name, named[0]) && p.ref).map((p) => p.ref!))];
    if (!refs.length) return refuse(NO_PERSON);
    // Rapor kişiyi kasadaki koduyla süzer; kod şubeden şubeye başka kişiye verilmiş olabilir.
    if (people.some((p) => p.ref && refs.includes(p.ref) && !sameName(p.name, named[0]))) return refuse(SHARED_CODE);
    const params = { groupBy: 'product', staffs: refs.map(encodeURIComponent).join(',') };
    return kit.collect(['Kişi', 'Ürün', 'Adet', 'Satış tutarı'], [kit.link('Satış sayıları', 'sell-counts', params)], { rows: 30 }, async (s, fmt) => {
      const r = await kit.report('sell-counts', { ...params, ...s.q });
      const products = byQuantity(r);
      const [quantity, revenue] = [num(r.totals?.quantity), num(r.totals?.revenue)];
      const data = { productCount: products.length, quantity, revenue, products: products.slice(0, PRODUCTS) };
      if (!products.length) return { text: 'bu kişinin kayıtlı ürün satışı yok.', rows: [], data };
      return { text: `Bu kişi ${nf(products.length)} ürün sattı: ${nf(quantity)} adet, ${fmt(revenue)}. En çok ${products[0].product} (${nf(products[0].quantity)} adet).${refs.length > 1 ? ' Aynı adlı kişiler birlikte sayılır.' : ''}`, rows: products.map((p) => [named[0], p.product, p.quantity, fmt(p.revenue)]), data };
    });
  }
  const params = { groupBy: 'product', measure: 'quantity' as const };
  return kit.collect(['Kişi', 'En çok sattığı ürünler', 'Toplam adet'], [kit.link('Personel dağılımı', 'staff-matrix', params)], { rows: PEOPLE_PER_PART }, async (s) => {
    // Ekran ilk 15 ürünü ayrı gösterir; kişinin en çok sattığı ürün onların dışında olabilir.
    const r = await kit.report('staff-matrix', { ...params, ...s.q, limit: EXPORT_ROWS });
    const products = r.columns.filter((c) => c.key.startsWith('c_'));
    const unknown = num(r.rows.find((x) => x.staff === NO_STAFF)?.total);
    const list = r.rows.filter((x) => x.staff !== NO_STAFF && num(x.total) > 0).map((x) => ({ staff: String(x.staff), quantity: num(x.total), top: products.map((c) => ({ product: c.label, quantity: num(x[c.key]) })).filter((p) => p.quantity > 0).sort((a, b) => b.quantity - a.quantity).slice(0, TOP) }))
      .sort((a, b) => b.quantity - a.quantity || a.staff.localeCompare(b.staff, 'tr'));
    const data = { people: list.length, quantity: list.reduce((a, x) => a + x.quantity, 0), withoutStaff: unknown };
    if (!list.length) return { text: 'personeli belli ürün satışı yok.', rows: [], data };
    return { text: `${nf(list.length)} kişi ${nf(data.quantity)} adet ürün sattı.${unknown > 0 ? ` ${nf(unknown)} adet satışta personel bilgisi yok.` : ''} Tek kişinin bütün ürünleri için adını yazın.`, rows: list.map((x) => [x.staff, x.top.map((p) => `${p.product} (${nf(p.quantity)})`).join(', '), x.quantity]), data };
  });
};

/** Çalışma saatleri raporunun okuduğu en uzun dönem. */
const HOURS_DAYS = 93;
const signedHours = (minutes: number) => `${minutes > 0 ? '+' : minutes < 0 ? '-' : ''}${hoursText(Math.abs(minutes))}`;
const staffHours: Run = async (kit, ctx) => {
  const { period } = ctx;
  if (spanDays(period) > HOURS_DAYS) return refuse(`Çalışma saatleri raporu en fazla ${HOURS_DAYS} günlük dönem okur. Örneğin "geçen ay" ya da "son 30 gün" yazabilirsiniz.`);
  const r = await kit.hours({ from: period.from, to: period.to, branchIds: ctx.branches.map((b) => b.id) });
  const names = ctx.person.length ? peopleNamed(ctx.person, [...new Set(r.rows.map((x) => x.personName))]) : null;
  if (names && !names.length) return refuse(NO_PERSON);
  if (names && names.length > 1) return refuse(MANY_PEOPLE);
  const rows = r.rows.filter((x) => (names ? sameName(x.personName, names[0]) : x.workedDays > 0 || x.plannedMinutes > 0)).sort((a, b) => b.activeMinutes - a.activeMinutes || a.personName.localeCompare(b.personName, 'tr'));
  const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((a, x) => a + f(x), 0);
  const worked = rows.filter((x) => x.workedDays > 0).length;
  const data = { from: period.from, to: period.to, people: worked, activeMinutes: sum((x) => x.activeMinutes), breakMinutes: sum((x) => x.breakMinutes), plannedMinutes: sum((x) => x.plannedMinutes) };
  const sources = [{ label: 'Çalışma saatleri', path: `/panel/calisma-saatleri?${new URLSearchParams({ from: period.from, to: period.to, ...(ctx.branches.length === 1 ? { branchId: ctx.branches[0].id } : {}) })}` }];
  if (!rows.length) return { text: `${ctx.when}: tamamlanmış giriş-çıkış kaydı yok.`, sources, data };
  return {
    text: `${ctx.when}: ${nf(worked)} kişi toplam ${hoursText(data.activeMinutes)} çalıştı (mola hariç); planlanan ${hoursText(data.plannedMinutes)}. Çıkışı girilmemiş kayıtlar sayılmaz.${rows.length > HOURS_ROWS ? ` Tabloda ilk ${HOURS_ROWS} kişi gösteriliyor.` : ''}`,
    table: { columns: ['Kişi', 'Gün', 'Çalıştığı', 'Mola', 'Planlanan', 'Fark'], rows: rows.slice(0, HOURS_ROWS).map((x) => [x.personName, x.workedDays, hoursText(x.activeMinutes), hoursText(x.breakMinutes), hoursText(x.plannedMinutes), signedHours(x.differenceMinutes)]) },
    rowCount: rows.length,
    sources,
    data,
  };
};
const HOURS_ROWS = 50;

// ---- Operasyon ----

/** Günün net cirosu, önceki haftanın aynı gününden bu yüzde kadar ayrılırsa sapma sayılır. */
const DEVIATION_PCT = 30;
const weeklyDeviations: Run = (kit, ctx) => {
  const { period } = ctx;
  const before = { from: addDays(period.from, -7), to: addDays(period.to, -7) };
  const sources = [kit.link('Gün defteri', 'ledger'), kit.link('Gün defteri · Önceki hafta', 'ledger', {}, before)];
  const note = period.running ? 'Bugün henüz bitmediği için sapma sayılmaz; haftalık tutarlar gün sonunda değişebilir.' : undefined;
  return kit.collect(['Gün', 'Net ciro', 'Önceki hafta aynı gün', 'Değişim', 'İptal', 'İndirim', 'Silinen'], sources, { range: { from: before.from, to: period.to }, note }, async (s, fmt) => {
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
    if (!now.rows.length && !old.rows.length) return { text: 'bu hafta da önceki hafta da kayıtlı satış yok.', rows: [], data };
    const off = days.filter((d) => d.deviates);
    const versus = (label: string, a: number, b: number) => {
      const pct = b > 0 ? change(a, b) : null;
      return `${label} ${fmt(a)} (önceki hafta ${fmt(b)}${pct === null ? '' : `, ${signedPct(pct)}`})`;
    };
    return {
      text: `${off.length ? `${nf(off.length)} günde net ciro önceki haftanın aynı gününden en az ${pctText(DEVIATION_PCT)} ayrıldı ya da karşılaştırılacak satış yoktu: ${off.map((d) => `${dayText(d.day)} ${d.changePct === null ? `${fmt(d.net)} (önceki hafta satış yok)` : signedPct(d.changePct)}`).join(', ')}.` : `Hiçbir günün net cirosu önceki haftanın aynı gününden ${pctText(DEVIATION_PCT)} ayrılmadı.`} ` +
        `${versus('Net ciro', t.net, p.net)}; ${versus('iptal', t.cancelled, p.cancelled)}; ${versus('indirim', t.discount, p.discount)}; ${versus('silinen ürün', t.removed, p.removed)}.`,
      rows: days.map((d) => [dayText(d.day), d.receipts || d.net ? fmt(d.net) : 'Satış yok', d.previousReceipts || d.previousNet ? fmt(d.previousNet) : 'Satış yok', d.changePct === null ? '—' : signedPct(d.changePct), fmt(d.cancelled), fmt(d.discount), fmt(d.removed)]),
      data,
    };
  });
};

// ---- Veri alanları: seçenek, paket servis, masa, müşteri ----

const optionSales: Run = (kit) => {
  return kit.collect(['Seçim grubu', 'Seçenek', 'Adet', 'Grup içi pay', 'Ek ciro'], [kit.link('Seçenek satışları', 'option-sales')], { rows: 30 }, async (s, fmt) => {
    const r = await kit.report('option-sales', s.q);
    const list = r.rows.map((x) => ({ group: String(x.group), option: String(x.option), quantity: num(x.quantity), sharePct: num(x.share), extra: num(x.extra) }))
      .sort((a, b) => b.quantity - a.quantity || b.extra - a.extra || a.option.localeCompare(b.option, 'tr'));
    const data = { quantity: num(r.totals?.quantity), extra: num(r.totals?.extra), options: list.slice(0, PRODUCTS) };
    if (!list.length) return { text: 'seçenekli satış kaydı yok. Yalnız satış ekranında seçilen seçenekler sayılır.', rows: [], data };
    const [top] = list;
    return {
      text: `En çok seçilen ${top.option} (${top.group}): ${nf(top.quantity)} adet. Toplam ${nf(data.quantity)} seçim, seçeneklerden ek ciro ${fmt(data.extra)}. Yalnız satış ekranında seçilenler sayılır.`,
      rows: list.map((x) => [x.group, x.option, x.quantity, pctText(x.sharePct), fmt(x.extra)]),
      data,
    };
  });
};

const deliverySales: Run = (kit) =>
  kit.collect(['Platform ya da kanal', 'Tür', 'Fiş', 'Ciro', 'Tahmini komisyon', 'Komisyon sonrası'], [kit.link('Satış kanalları', 'channels')], {}, async (s, fmt) => {
    const r = await kit.report('channels', s.q);
    const parts = r.rows.filter((x) => String(x.label).startsWith('Paket'));
    const of = (kind: string) => parts.find((x) => String(x.label).endsWith(kind));
    const [market, own] = [of('pazaryeri'), of('komisyonsuz')];
    const [net, receipts, all] = [num(market?.net) + num(own?.net), num(market?.receipts) + num(own?.receipts), num(r.totals?.net)];
    const platforms = (r.sections?.[0]?.rows ?? []).filter((x) => num(x.receipts) || num(x.net))
      .map((x) => ({ label: String(x.label), type: String(x.type), receipts: num(x.receipts), net: num(x.net), commission: x.after === null ? null : num(x.commission), after: x.after === null ? null : num(x.after) }));
    const sharePct = all > 0 ? Math.round((net / all) * 1000) / 10 : null;
    const data = { net, receipts, sharePct, marketplace: { net: num(market?.net), receipts: num(market?.receipts) }, own: { net: num(own?.net), receipts: num(own?.receipts) }, platforms };
    if (!platforms.length) return { text: 'paket servis satışı yok.', rows: [], data };
    const missing = platforms.some((x) => x.after === null) ? ' Komisyon oranı girilmemiş platformun komisyonu hesaplanmadı.' : '';
    return {
      text: `Paket servis cirosu ${fmt(net)}, ${nf(receipts)} fiş${sharePct === null ? '' : `; cironun ${pctText(sharePct)} kadarı`}. Pazaryeri ${fmt(num(market?.net))}, komisyonsuz ${fmt(num(own?.net))}.${missing}`,
      rows: platforms.map((x) => [x.label, x.type, x.receipts, fmt(x.net), x.commission === null ? '—' : fmt(x.commission), x.after === null ? '—' : fmt(x.after)]),
      data,
    };
  });

const LATEST = 15;
const stampText = (v: unknown) => (v ? `${dayText(String(v).slice(0, 10))} ${String(v).slice(11, 16)}` : '—');
const tableHistory: Run = (kit) =>
  kit.collect(['Masa', 'Şube', 'Kapanış', 'Süre', 'Kişi', 'Tutar', 'Durum'], [kit.link('Masa geçmişi', 'table-history')], {}, async (s, fmt) => {
    const r = await kit.report('table-history', { ...s.q, limit: LATEST });
    const card = (key: string) => r.cards?.find((c) => c.key === key)?.value;
    const [count, receipts, net, guests, minutes] = [num(r.count), num(card('receipts')), num(card('net')), num(card('guests')), card('minutes')];
    const latest = r.rows.slice(0, LATEST).map((x) => ({ table: String(x.table), branch: String(x.branch), closed: x.closed as string | null, minutes: x.minutes === null ? null : num(x.minutes), guests: x.guests === null ? null : num(x.guests), total: num(x.total), status: String(x.status) }));
    const data = { count, receipts, net, guests, avgMinutes: minutes ?? null, latest };
    if (!count) return { text: 'masalı adisyon kaydı yok.', rows: [], data };
    return {
      text: `${nf(count)} masalı adisyon; kapanan ${nf(receipts)}, ciro ${fmt(net)}, ${nf(guests)} kişi${minutes === null || minutes === undefined ? '' : `, ortalama oturma ${hoursText(num(minutes))}`}.${count > latest.length ? ` Tabloda en son ${LATEST} adisyon gösteriliyor.` : ''}`,
      rows: latest.map((x) => [x.table, x.branch, stampText(x.closed), x.minutes === null ? '—' : hoursText(x.minutes), x.guests ?? '—', fmt(x.total), x.status]),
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
      const when = at.toLocaleString('tr-TR', { timeZone: b.tz, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      items.push({ at, row: [when, t.memberName ?? '—', LOYALTY_KINDS[t.kind as keyof typeof LOYALTY_KINDS] + (t.reversed ? ' (geri alındı)' : ''), t.points, t.amount === null ? '—' : money(t.amount, b.currency), t.branchName ?? '—'] });
    }
  }
  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  const sources = [{ label: 'Sadakat hareketleri', path: '/panel/sadakat/hareketler' }];
  const more = businesses.length > LOYALTY_BUSINESSES ? ` İlk ${LOYALTY_BUSINESSES} işletme okundu; diğerleri için işletmenin adını yazın.` : '';
  const data = { from, to, total, earned: counts.EARN, redeemed: counts.REDEEM, adjusted: counts.ADJUST, expired: counts.EXPIRE };
  if (!total) return { text: `${ctx.when}: müşterilerin sadakat işlemi yok.${more}`, sources, data };
  items.sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    text: `${ctx.when}: ${nf(total)} sadakat işlemi: ${(Object.keys(counts) as (keyof typeof counts)[]).filter((k) => counts[k]).map((k) => `${nf(counts[k])} ${LOYALTY_KINDS[k].toLocaleLowerCase('tr')}`).join(', ')}. Geri alınan işlemler de sayılır.${total > LATEST ? ` Tabloda en son ${LATEST} işlem gösteriliyor.` : ''}${more}`,
    table: { columns: ['Zaman', 'Müşteri', 'İşlem', 'Puan', 'Tutar', 'Şube'], rows: items.slice(0, LATEST).map((x) => x.row) },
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
  if (ctx.branch) return refuse('Mobil uygulama sayıları şubelere ayrılmaz; şube adı yazmadan, işletmenin tamamı için sorabilirsiniz.');
  const ids = [...new Set(ctx.branches.map((b) => b.businessId))].filter((id) => ctx.access.coversBusiness('LOYALTY_MANAGE', id));
  if (!ids.length) return refuse('Mobil uygulama sayılarını görmek için işletmenin tamamında sadakat yetkisi gerekir.');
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
    text: `${ctx.when}: ${parts.map((p) => (many ? `${p.name}: ` : '') + p.part.text).join(' ')}${ids.length > shown.length ? ` İlk ${APP_BUSINESSES} işletme okundu; diğerleri için işletmenin adını yazın.` : ''}`,
    table: rows.length ? { columns, rows } : undefined,
    sources: [{ label: 'Mobil uygulama raporu', path: '/panel/sadakat/mobil-uygulama' }],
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
      ? `mobil uygulamayı ${nf(used)} üye kullandı (önceki dönem ${nf(before)}); ${nf(newUsers)} yeni kullanıcı, ${nf(installs)} bildirim açan kurulum. Uygulamadan ${nf(orders)} sipariş, iadesi düşülmüş satış ${b.money(sales)}.`
      : 'mobil uygulama kullanımı yok.',
    rows: any ? [[b.name, used, before, newUsers, installs, orders, b.money(sales)]] : [],
    data: { activeMembers: used, previousActiveMembers: before, newUsers, installs, orders, sales },
  };
}, ['İşletme', 'Kullanan üye', 'Önceki dönem', 'Yeni kullanıcı', 'Kurulum', 'Sipariş', 'Satış']);

const appPayments = overApps(async (tx, b, ctx) => {
  const p = await paymentSummary(tx, b.id, b.tz, ctx.period.from, ctx.period.to);
  const any = p.count || p.refunds || p.pendingRefunds;
  return {
    text: any
      ? `uygulamadan ${nf(p.count)} ödeme, ${b.money(p.total)} (${nf(p.payers)} üye). İade ${b.money(p.refundTotal)}, kalan ${b.money(p.net)}.${p.pendingRefunds ? ` Bankadan sonucu beklenen ${nf(p.pendingRefunds)} iade (${b.money(p.pendingRefundTotal)}) düşülmedi.` : ''}`
      : 'uygulamadan alınan ödeme yok.',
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
      ? `mobil uygulamadan en çok satılan: ${list.slice(0, TOP).map((p) => `${p.product} (${nf(p.quantity)} adet)`).join(', ')}. İadeler düşüldü.${products.length > list.length ? ` Tabloda ilk ${APP_PRODUCTS} ürün gösteriliyor.` : ''}`
      : 'uygulamadan satılan ürün yok.',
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
      ? `${typeof total === 'number' ? nf(total) : total} personel; yaş bandı, cinsiyet, medeni durum, eğitim, kıdem ve rol dağılımı tabloda. 3 kişiden az olan gruplar gizlidir.`
      : total === 0 ? 'etkin personel yok.' : 'bu kapsamda 3 kişiden az personel var; gizlilik için dağılım gösterilmez.') +
      (left ? ` Satışını göremediğiniz ${nf(left)} şube sayılmadı.` : ''),
    table: groups.length ? { columns: ['Boyut', 'Grup', 'Kişi', 'Pay'], rows: groups.map((g) => [g.dimension, g.group, g.count ?? 'Gizli', g.sharePct === null ? 'Gizli' : pctText(g.sharePct)]) } : undefined,
    sources: [kit.link('Personel demografisi', 'staff-demographics')],
    data: { groups },
  };
};

const BUYERS = 30;
/** Mal girişini kaydeden ve satın alma siparişini açan kişi. Siparişin teslimi de mal girişidir: iki tutar toplanmaz. */
const staffPurchases: Run = (kit, ctx) => {
  const sources = [{ label: 'Mal girişleri', path: '/panel/stok/giris' }, { label: 'Satın alma', path: '/panel/stok/satin-alma' }];
  return kit.collect(['Kişi', 'Mal girişi', 'Giriş tutarı', 'Satın alma siparişi', 'Sipariş tutarı'], sources, { idle: 'purchase', rows: BUYERS }, async (s, fmt) => {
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
        ? `${nf(people.length)} kişi: ${nf(totals.entries)} mal girişi, ${fmt(totals.entered)}; ${nf(totals.orders)} satın alma siparişi, ${fmt(totals.ordered)}. Siparişin teslimi mal girişine de yazılır, iki tutar toplanmaz. Fiyatı girilmeyen ürün tutara girmez.`
        : 'mal girişi ya da satın alma siparişi yok.',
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
  return kit.collect(['Ürün', 'Gerekçe', 'Öneri', 'Adet', 'Satış tutarı', 'Marj'], [kit.link('Satış sayıları', 'sell-counts', params)], { rows: SUGGESTIONS }, async (s, fmt) => {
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
        ...(lowSales ? [`Az satıyor: ${nf(x.quantity)} adet, ürün başına ortalama ${nf(average)}`] : []),
        ...(lowMargin ? [`Marjı düşük: ${pctText(x.marginPct!)}${menuMargin === null ? '' : `, menü ortalaması ${pctText(menuMargin)}`}`] : []),
      ];
      const advice = lowSales && lowMargin ? 'Menüde kalmasını gözden geçirin' : lowMargin ? 'Fiyatını ya da reçetesini gözden geçirin' : 'Öne çıkarın ya da menüdeki yerini gözden geçirin';
      return { ...x, lowSales, lowMargin, reasons, advice };
    }).filter((x) => x.reasons.length)
      .sort((a, b) => Number(b.lowSales && b.lowMargin) - Number(a.lowSales && a.lowMargin) || Number(b.lowMargin) - Number(a.lowMargin) || (a.lowMargin ? a.marginPct! - b.marginPct! : a.quantity - b.quantity) || a.product.localeCompare(b.product, 'tr'));
    const [slow, thin] = [list.filter((x) => x.lowSales).length, list.filter((x) => x.lowMargin).length];
    const data = { products: sold.length, averageQuantity: average, menuMarginPct: menuMargin, unknownCost: known ? unknown : null, costState: state, lowSalesShare: LOW_SALES, lowMarginPoints: LOW_MARGIN_POINTS, suggestions: list.slice(0, SUGGESTIONS) };
    if (!sold.length) return { text: 'kayıtlı ürün satışı yok; öneri çıkarılamıyor.', rows: [], data };
    const margin = known
      ? unknown ? `Maliyeti tam bilinmeyen ${nf(unknown)} ürün marj önerisine girmedi.` : ''
      : NO_MARGIN[state] ?? 'Marj önerisi verilmedi: maliyet, bu bağlantının izinli grupları dışında.';
    const few = sold.length < MIN_PRODUCTS ? ` Az satan ürün için en az ${MIN_PRODUCTS} ürünün satışı gerekir.` : '';
    return {
      text: `${list.length ? `${nf(list.length)} ürün için öneri var: ${nf(slow)} az satan, ${nf(thin)} düşük marjlı.` : 'Öneri gerektiren ürün bulunmadı.'} Dönemde satılan ${nf(sold.length)} ürüne bakıldı; hiç satılmayan ürün bu listede yer almaz.${few}${margin ? ` ${margin}` : ''}`,
      rows: list.map((x) => [x.product, x.reasons.join('. '), x.advice, x.quantity, fmt(x.revenue), x.marginPct === null ? 'Bilinmiyor' : pctText(x.marginPct)]),
      data,
    };
  });
};

export const PRESET_ANSWERS: Record<string, Run> = {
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
