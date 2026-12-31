import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { ITEM_UNITS } from '../sales/item-units';
import { PAYMENT_LABEL } from '../sales/normalized';
import { signedPct as signed } from './answer-format';
import { answerLocale, say } from './say';
import type { ToolResult } from './tools';

type Answer = Omit<ToolResult, 'tool'>;
const LIMIT = 15;
export const money = (minor: number, currency: string) =>
  (minor / 100).toLocaleString(answerLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (currency === 'TRY' ? 'TL' : currency);

/**
 * Match sale_set_business_date, including the overnight fallback for branches
 * with no explicit cut-off: the SQL form of recordedClock/recordedDayShift
 * (common/clock.ts). A till-supplied business_date remains authoritative.
 * Compare to the same local wall time, not a full day, even across DST changes.
 * Callers pass only active branches visible under SALES_VIEW.
 */
export function windows(branchIds: string[], now: Date) {
  return Prisma.sql`WITH local_clock AS (
    SELECT br.id, br.name, b.name AS business, b.currency,
      COALESCE(br.timezone,b.timezone,'Europe/Istanbul') AS tz,
      COALESCE(br.day_cutoff_hour, CASE WHEN t.close_hour < t.open_hour THEN t.close_hour END, 0) AS cutoff
    FROM branches br JOIN businesses b ON b.id = br.business_id
    LEFT JOIN branch_sales_targets t ON t.branch_id = br.id
    WHERE br.id = ANY(${branchIds}::uuid[])
  ), days AS (
    SELECT *, ((${now.toISOString()}::timestamptz AT TIME ZONE tz) - make_interval(hours => cutoff))::date AS workday,
      (((${now.toISOString()}::timestamptz AT TIME ZONE tz) - INTERVAL '7 days') AT TIME ZONE tz) AT TIME ZONE 'UTC' AS last_until,
      (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') AS until
    FROM local_clock
  )`;
}

const today = Prisma.sql`FROM days d JOIN sales s ON s.branch_id = d.id AND s.business_date = d.workday
  AND s.status = 'COMPLETED' AND s.sold_at <= d.until`;

export type BranchSales = {
  branch: string; day: string; currency: string; receipts: number; returns: number;
  net: number; last_week: number; last_count: number;
  /** İadeler düşülmeden önce (ortalama sepet için). */
  gross?: number;
  /** Yalnız "dün": ondan önceki günün cirosu. */
  day_before?: number;
};

/** Karşılaştırmanın adı; varsayılanı bugündür. `last_*` alanları karşılaştırılan dönemindir. */
export interface RevenueView {
  /** "Geçen haftanın aynı saatine göre". */
  against: string;
  /** Karşılaştırılan dönemde kayıt yoksa. */
  none: string;
  columns: string[];
  row: (b: BranchSales) => (string | number)[];
}
const changePct = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);
const signedPct = (v: number | null) => (v === null ? '' : ` (${signed(v)})`);
const sold = (b: { net: number; receipts: number; returns: number }) => !!(b.receipts || b.returns || b.net);
const REVENUE_ROWS = 100;
const todayView = (): RevenueView => ({
  against: say('Geçen haftanın aynı saatine göre'),
  none: say('Geçen hafta aynı saate kadar kayıt yok.'),
  columns: [say('Şube'), say('İş günü'), say('Net ciro'), say('Fiş'), say('Geçen hafta aynı saat')],
  row: (b) => [b.branch, b.day, money(b.net, b.currency), b.receipts, b.last_count ? money(b.last_week, b.currency) : '—'],
});
/** Bugün dışındaki dönemlerin tablosu. `column`: karşılaştırma sütununun başlığı. */
export const periodView = (against: string, none: string, column: string): RevenueView => ({
  against,
  none,
  columns: [say('Şube'), say('Net ciro'), say('Fiş'), column, say('Değişim')],
  row: (b) => [b.branch, sold(b) ? money(b.net, b.currency) : say('Satış yok'), b.receipts, b.last_count ? money(b.last_week, b.currency) : say('Satış yok'), signedPct(changePct(b.net, b.last_week)).replace(/[ ()]/g, '') || '—'],
});

/** Şube ve para birimi başına bir satır gelir. Farklı para birimleri toplanmaz, her birinin ara toplamı yazılır. */
export function revenueAnswer(all: BranchSales[], view: RevenueView = todayView()): Answer {
  const active = all.filter((b) => sold(b) || b.last_count);
  const sources = [{ label: say('Şube gelir raporu'), path: '/panel/satis-raporlari/branches' }];
  if (!active.length) return { text: say('kayıtlı satış yok. {none}', { none: view.none }), sources, data: { totals: [], results: [], unit: 'minor' } };
  const currencies = [...new Set(active.map((b) => b.currency))].sort();
  // Satışı olmayan şube tabloda kalır; yalnız onun para birimi ayrı bir toplam doğurmaz.
  const results = currencies.map((currency) => {
    const own = all.filter((b) => b.currency === currency);
    const sum = (f: (b: BranchSales) => number) => own.reduce((a, b) => a + f(b), 0);
    return {
      currency, net: sum((b) => b.net), receipts: sum((b) => b.receipts), returns: sum((b) => b.returns), gross: sum((b) => b.gross ?? 0), previousNet: sum((b) => b.last_week), previousCount: sum((b) => b.last_count), dayBefore: sum((b) => b.day_before ?? 0),
      branches: own.map((b) => ({ branch: b.branch, day: b.day, net: b.net, receipts: b.receipts, returns: b.returns, previousNet: b.last_week, changePct: changePct(b.net, b.last_week) })),
    };
  });
  const text = results.map((v) => {
    const fmt = (x: number) => money(x, v.currency);
    const diff = v.net - v.previousNet;
    const now = !sold(v) ? (results.length > 1 ? say('{currency} cinsinden kayıtlı satış yok.', { currency: v.currency }) : say('Kayıtlı satış yok.')) :
      say('Net ciro {net}, {receipts} satış fişi.{part}', { net: fmt(v.net), receipts: v.receipts.toLocaleString(answerLocale()), part: v.returns ? ' ' + say('{returns} iade düşüldü.', { returns: fmt(v.returns) }) : '' });
    const comparison = !v.previousCount ? view.none :
      diff === 0 ? say('{against} değişmedi ({previousNet}).', { against: view.against, previousNet: fmt(v.previousNet) }) :
      say('{against} {diff} {part}{changePct}; o zaman {previousNet}.', { against: view.against, diff: fmt(Math.abs(diff)), part: diff < 0 ? say('daha düşük') : say('daha yüksek'), changePct: signedPct(changePct(v.net, v.previousNet)), previousNet: fmt(v.previousNet) });
    return `${now} ${comparison}`;
  });
  return {
    text: text.join(' ') + (results.length > 1 ? ' ' + say('Farklı para birimleri toplanmadı.') : '') +
      (all.length > REVENUE_ROWS ? ' ' + say('Tabloda {count} satırın ilk {REVENUE_ROWS} tanesi gösteriliyor.', { count: all.length, REVENUE_ROWS }) : ''),
    table: { columns: view.columns, rows: all.slice(0, REVENUE_ROWS).map(view.row) },
    sources,
    data: {
      totals: results.map((v) => ({ currency: v.currency, net: v.net, receipts: v.receipts, returns: v.returns, lastWeek: v.previousNet, lastCount: v.previousCount })),
      results: results.map(({ gross: _gross, dayBefore: _dayBefore, previousCount: _count, ...v }) => ({ ...v, changePct: changePct(v.net, v.previousNet) })),
      unit: 'minor',
    },
  };
}

/** Ciro dönemi. `today`: her şubenin kendi iş günü okunur (gece yarısı ile kesim saati arasında şubelerin günü farklıdır). */
export interface RevenueRange {
  from: string;
  to: string;
  previous: { from: string; to: string };
  running: boolean;
  today: boolean;
  /** Geçmiş yanıt yeniden kuruluyor: o andan sonraki satış sayılmaz. */
  replay: boolean;
}

/**
 * Şube ve para birimi başına ciro; panelin şube raporuyla aynı kural: kayıtlı
 * iş günü, ciro dışı tutar hariç, iadeler düşülür. Süren dönemin önceki dönemi
 * son gününde aynı yerel saatte kesilir. Arşivdeki şube yalnız satışı varsa gelir.
 */
export function revenueRows(tx: Tx, branchIds: string[], now: Date, r: RevenueRange): Promise<BranchSales[]> {
  const signed = Prisma.sql`(CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total)`;
  const current = Prisma.sql`s.business_date BETWEEN d.f AND d.t`;
  // Saat sınırı süzgecin içindedir: "ondan önceki gün" için okunan satır önceki dönemin son gününe düşebilir.
  const before = Prisma.sql`s.business_date BETWEEN d.pf AND d.pt AND (NOT ${r.running}::boolean OR s.business_date < d.cut_day OR s.sold_at <= d.cut)`;
  return tx.$queryRaw<BranchSales[]>(Prisma.sql`${windows(branchIds, now)},
    lagged AS (SELECT d.*, GREATEST(${r.to}::date - workday, 0) AS behind FROM days d),
    spans AS (SELECT l.*,
      ${r.from}::date - x.lag AS f, ${r.to}::date - x.lag AS t, ${r.previous.from}::date - x.lag AS pf, ${r.previous.to}::date - x.lag AS pt,
      ${r.previous.to}::date - l.behind AS cut_day,
      (((${now.toISOString()}::timestamptz AT TIME ZONE tz) - make_interval(days => ${r.to}::date - ${r.previous.to}::date)) AT TIME ZONE tz) AT TIME ZONE 'UTC' AS cut
      FROM lagged l CROSS JOIN LATERAL (SELECT CASE WHEN ${r.today}::boolean THEN l.behind ELSE 0 END AS lag) x)
    SELECT concat(d.business, ' · ', d.name) AS branch, d.t::text AS day, COALESCE(s.currency, d.currency) AS currency,
      COUNT(*) FILTER (WHERE s.type = 'SALE' AND ${current})::int AS receipts,
      COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.type = 'RETURN' AND ${current}), 0)::float8 AS returns,
      COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.type = 'SALE' AND ${current}), 0)::float8 AS gross,
      COALESCE(SUM(${signed}) FILTER (WHERE ${current}), 0)::float8 AS net,
      COALESCE(SUM(${signed}) FILTER (WHERE ${before}), 0)::float8 AS last_week,
      COUNT(*) FILTER (WHERE ${before})::int AS last_count,
      COALESCE(SUM(${signed}) FILTER (WHERE s.business_date = d.f - 1), 0)::float8 AS day_before
    FROM spans d JOIN branches br ON br.id = d.id JOIN businesses b ON b.id = br.business_id
    LEFT JOIN sales s ON s.branch_id = d.id AND s.status = 'COMPLETED' AND s.business_date BETWEEN d.pf AND d.t AND (
      (${current} AND (NOT ${r.replay}::boolean OR s.sold_at <= d.until))
      OR (${before})
      OR s.business_date = d.f - 1)
    GROUP BY d.id, d.business, d.name, d.t, d.currency, br.archived_at, b.archived_at, COALESCE(s.currency, d.currency)
    HAVING (br.archived_at IS NULL AND b.archived_at IS NULL) OR COUNT(s.id) FILTER (WHERE (${current}) OR (${before})) > 0
    ORDER BY currency, net DESC, branch, d.id`);
}

export async function reportToday(tx: Tx, branchIds: string[], now: Date, key: 'payments_today' | 'top_products_today' | 'covers_today'): Promise<Answer> {
  if (!branchIds.length) return { text: say('Satışlarını görebildiğiniz etkin şube yok.'), sources: [], denied: true };
  const scope = windows(branchIds, now);
  if (key === 'top_products_today') {
    const rows = await tx.$queryRaw<{ name: string; quantity: number; amount: number; currency: string }[]>(Prisma.sql`${scope}
      SELECT i.name, s.currency,
        SUM(CASE WHEN s.type = 'RETURN' THEN -${ITEM_UNITS} ELSE ${ITEM_UNITS} END)::float8 AS quantity,
        SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END)::float8 AS amount
      ${today} JOIN sale_items i ON i.sale_id = s.id
      WHERE NOT i.treat AND NOT i.non_revenue
      GROUP BY i.name,s.currency
      HAVING SUM(CASE WHEN s.type = 'RETURN' THEN -${ITEM_UNITS} ELSE ${ITEM_UNITS} END) > 0
      ORDER BY quantity DESC, i.name, s.currency LIMIT ${LIMIT}`);
    const first = rows[0];
    return {
      text: first ? say('Bugün en çok satan ürün {name}. İadeler düşüldükten sonra {quantity} birim, {amount}. Aynı adlı ürünler birlikte sayıldı. İkram ve ciro dışı kalemler hariç.', { name: first.name, quantity: first.quantity.toLocaleString(answerLocale()), amount: money(first.amount, first.currency) }) :
        say('Bu iş gününde pozitif net satış miktarı olan ürün kaydı yok.'),
      table: rows.length ? { columns: [say('Ürün'), say('Net miktar'), say('Satır tutarı')], rows: rows.map(r => [r.name, r.quantity, money(r.amount, r.currency)]) } : undefined,
      sources: [{ label: say('Kalem dökümü'), path: '/panel/satis-raporlari/items' }],
      data: { products: rows, unit: 'minor' },
    };
  }
  if (key === 'payments_today') {
    // Aggregate discounts before joining payments. Split payments must not
    // multiply a ticket's discount. Unknown payment types stay unclassified.
    const rows = await tx.$queryRaw<{ method: string; amount: number; currency: string; discount: number; receipts: number }[]>(Prisma.sql`${scope},
      tickets AS (SELECT s.id,s.currency,s.type,s.total,s.discount_total ${today}),
      discounts AS (SELECT currency, SUM(CASE WHEN type='SALE' THEN discount_total ELSE 0 END)::float8 AS discount FROM tickets GROUP BY currency)
      SELECT COALESCE(p.method::text,'UNKNOWN') AS method, t.currency, ds.discount, COUNT(DISTINCT t.id)::int AS receipts,
        SUM((CASE WHEN t.type = 'RETURN' THEN -1 ELSE 1 END)*COALESCE(p.amount,t.total))::float8 AS amount
      FROM tickets t JOIN discounts ds ON ds.currency = t.currency LEFT JOIN sale_payments p ON p.sale_id=t.id
      GROUP BY 1,t.currency,ds.discount ORDER BY t.currency,amount DESC,method`);
    const discounts = [...new Map(rows.map(r => [r.currency, r.discount]))].map(([currency, value]) => money(value, currency));
    return {
      text: rows.length ? say('Bugünkü satış indirimleri toplamı {discounts}. Tutarlar iadeler düşüldükten sonra gösterilir. Bölünen fişler birden fazla satırda sayılabilir.', { discounts: discounts.join(' ' + say('ve') + ' ') }) :
        say('Bu iş gününde tamamlanmış fiş yok.'),
      table: rows.length ? { columns: [say('Ödeme türü'), say('Fiş'), say('Net tutar')], rows: rows.map(r => [say(PAYMENT_LABEL[r.method as keyof typeof PAYMENT_LABEL] ?? r.method), r.receipts, money(r.amount, r.currency)]) } : undefined,
      sources: [{ label: say('Ödemeler'), path: '/panel/satis-raporlari/payments' }, { label: say('Satış raporları'), path: '/panel/satis-raporlari' }],
      data: { payments: rows, unit: 'minor' },
    };
  }

  const rows = await tx.$queryRaw<{ branch: string; guests: number; receipts: number; known: number; amount: number; currency: string }[]>(Prisma.sql`${scope}
    SELECT concat(d.business,' · ',d.name) AS branch, s.currency, COUNT(*)::int AS receipts,
      COUNT(*) FILTER (WHERE s.guest_count > 0)::int AS known,
      COALESCE(SUM(s.guest_count) FILTER (WHERE s.guest_count > 0),0)::int AS guests,
      COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.guest_count > 0),0)::float8 AS amount
    ${today} WHERE s.type = 'SALE'
    GROUP BY d.id,d.business,d.name,s.currency ORDER BY guests DESC,branch,d.id`);
  const guests = rows.reduce((s, r) => s + r.guests, 0);
  const missing = rows.reduce((s, r) => s + r.receipts - r.known, 0);
  return {
    text: (guests ? say('Bu iş gününde kaydedilen kuver toplamı {guests}. Kişi başı hesap yalnızca kuveri girilmiş satış fişlerine dayanır.', { guests }) : say('Bugün kuver kaydı yok.')) +
      (missing ? ' ' + say('{missing} fişte kişi sayısı eksik.', { missing }) : '') + (rows.length > LIMIT ? ' ' + say('İlk {LIMIT} satır gösteriliyor.', { LIMIT }) : ''),
    table: rows.length ? { columns: [say('Şube'), say('Kuver'), say('Kişi başı satış'), say('Eksik fiş')], rows: rows.slice(0, LIMIT).map(r => [r.branch, r.guests, r.guests ? money(Math.round(r.amount / r.guests), r.currency) : '—', r.receipts - r.known]) } : undefined,
    sources: [{ label: say('Kuver raporu'), path: '/panel/satis-raporlari/covers' }],
    data: { guests, missing },
  };
}
