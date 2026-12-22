import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { PAYMENT_LABEL } from '../sales/normalized';
import type { ToolResult } from './tools';

type Answer = Omit<ToolResult, 'tool'>;
const LIMIT = 15;
export const money = (minor: number, currency: string) =>
  (minor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (currency === 'TRY' ? 'TL' : currency);

/**
 * Match sale_set_business_date, including the overnight fallback for branches
 * with no explicit cut-off. A till-supplied business_date remains authoritative.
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

/** Şubelerin süren iş günlerinin en ilerisi; "dün" ve "bu hafta" buna göre bulunur. */
export async function latestWorkday(tx: Tx, branchIds: string[], now: Date): Promise<string | null> {
  if (!branchIds.length) return null;
  const [row] = await tx.$queryRaw<{ day: string | null }[]>(Prisma.sql`${windows(branchIds, now)} SELECT MAX(workday)::text AS day FROM days`);
  return row?.day ?? null;
}

const today = Prisma.sql`FROM days d JOIN sales s ON s.branch_id = d.id AND s.business_date = d.workday
  AND s.status = 'COMPLETED' AND s.sold_at <= d.until`;

type BranchSales = {
  branch: string; day: string; currency: string; receipts: number; returns: number;
  net: number; last_week: number; last_count: number;
};

export function revenueAnswer(branches: BranchSales[]): Answer {
  const totals = new Map<string, { net: number; receipts: number; returns: number; lastWeek: number; lastCount: number }>();
  for (const r of branches) {
    const v = totals.get(r.currency) ?? { net: 0, receipts: 0, returns: 0, lastWeek: 0, lastCount: 0 };
    v.net += r.net;
    v.receipts += r.receipts;
    v.returns += r.returns;
    v.lastWeek += r.last_week;
    v.lastCount += r.last_count;
    totals.set(r.currency, v);
  }
  const summary = [...totals].map(([currency, values]) => ({ currency, ...values }));
  const text = summary.map(v => {
    const fmt = (x: number) => money(x, v.currency);
    const diff = v.net - v.lastWeek;
    const comparison = !v.lastCount ? 'Geçen hafta aynı saate kadar kayıt yok.' :
      diff === 0 ? 'Geçen haftanın aynı saatine göre değişmedi.' :
      `Geçen haftanın aynı saatine göre ${fmt(Math.abs(diff))} ${diff < 0 ? 'daha düşük' : 'daha yüksek'}.`;
    const result = !v.receipts && !v.returns ? `Bu iş gününde ${v.currency} cinsinden tamamlanmış satış yok.` :
      `Bu iş gününde ${v.receipts} satış fişiyle net ciro ${fmt(v.net)}.${v.returns ? ' ' + fmt(v.returns) + ' iade düşüldü.' : ''}`;
    return result + ' ' + comparison;
  }).join(' ');
  return {
    text: text + (branches.length > LIMIT ? ` Tabloda ${branches.length} satırın ilk ${LIMIT} tanesi gösteriliyor.` : ''),
    table: {
      columns: ['Şube', 'İş günü', 'Net ciro', 'Fiş', 'Geçen hafta aynı saat'],
      rows: branches.slice(0, LIMIT).map(b => [b.branch, b.day, money(b.net, b.currency), b.receipts, b.last_count ? money(b.last_week, b.currency) : '—']),
    },
    sources: [{ label: 'Şube gelir raporu', path: '/panel/satis-raporlari/branches' }],
    data: { totals: summary, unit: 'minor' },
  };
}

export async function reportToday(tx: Tx, branchIds: string[], now: Date, key: 'revenue_today' | 'payments_today' | 'top_products_today' | 'covers_today'): Promise<Answer> {
  if (!branchIds.length) return { text: 'Satışlarını görebildiğiniz etkin şube yok.', sources: [], denied: true };
  const scope = windows(branchIds, now);
  if (key === 'revenue_today') {
    const rows = await tx.$queryRaw<BranchSales[]>(Prisma.sql`${scope}
      SELECT concat(d.business, ' · ', d.name) AS branch, d.workday::text AS day, COALESCE(s.currency,d.currency) AS currency,
        COUNT(*) FILTER (WHERE s.type = 'SALE' AND s.business_date = d.workday)::int AS receipts,
        COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.type = 'RETURN' AND s.business_date = d.workday),0)::float8 AS returns,
        COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total))
          FILTER (WHERE s.business_date = d.workday),0)::float8 AS net,
        COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total))
          FILTER (WHERE s.business_date = d.workday - 7),0)::float8 AS last_week,
        COUNT(*) FILTER (WHERE s.business_date = d.workday - 7)::int AS last_count
      FROM days d LEFT JOIN sales s ON s.branch_id = d.id AND s.status = 'COMPLETED'
        AND ((s.business_date = d.workday AND s.sold_at <= d.until) OR (s.business_date = d.workday - 7 AND s.sold_at <= d.last_until))
      GROUP BY d.id,d.business,d.name,d.workday,COALESCE(s.currency,d.currency)
      ORDER BY currency,net DESC,branch,d.id`);
    return revenueAnswer(rows);
  }
  if (key === 'top_products_today') {
    const rows = await tx.$queryRaw<{ name: string; quantity: number; amount: number; currency: string }[]>(Prisma.sql`${scope}
      SELECT i.name, s.currency,
        SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END)::float8 AS quantity,
        SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END)::float8 AS amount
      ${today} JOIN sale_items i ON i.sale_id = s.id
      WHERE NOT i.treat AND NOT i.non_revenue
      GROUP BY i.name,s.currency
      HAVING SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END) > 0
      ORDER BY quantity DESC, i.name, s.currency LIMIT ${LIMIT}`);
    const first = rows[0];
    return {
      text: first ? `Bugün en çok satan ürün ${first.name}. İadeler düşüldükten sonra ${first.quantity.toLocaleString('tr-TR')} birim, ${money(first.amount, first.currency)}. Aynı adlı ürünler birlikte sayıldı. İkram ve ciro dışı kalemler hariç.` :
        'Bu iş gününde pozitif net satış miktarı olan ürün kaydı yok.',
      table: rows.length ? { columns: ['Ürün', 'Net miktar', 'Satır tutarı'], rows: rows.map(r => [r.name, r.quantity, money(r.amount, r.currency)]) } : undefined,
      sources: [{ label: 'Kalem dökümü', path: '/panel/satis-raporlari/items' }],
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
      text: rows.length ? `Bugünkü satış indirimleri toplamı ${discounts.join(' ve ')}. Tutarlar iadeler düşüldükten sonra gösterilir. Bölünen fişler birden fazla satırda sayılabilir.` :
        'Bu iş gününde tamamlanmış fiş yok.',
      table: rows.length ? { columns: ['Ödeme türü', 'Fiş', 'Net tutar'], rows: rows.map(r => [PAYMENT_LABEL[r.method as keyof typeof PAYMENT_LABEL] ?? r.method, r.receipts, money(r.amount, r.currency)]) } : undefined,
      sources: [{ label: 'Ödemeler', path: '/panel/satis-raporlari/payments' }, { label: 'Satış raporları', path: '/panel/satis-raporlari' }],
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
    text: (guests ? `Bu iş gününde kaydedilen kuver toplamı ${guests}. Kişi başı hesap yalnızca kuveri girilmiş satış fişlerine dayanır.` : 'Bugün kuver kaydı yok.') +
      (missing ? ` ${missing} fişte kişi sayısı eksik.` : '') + (rows.length > LIMIT ? ` İlk ${LIMIT} satır gösteriliyor.` : ''),
    table: rows.length ? { columns: ['Şube', 'Kuver', 'Kişi başı satış', 'Eksik fiş'], rows: rows.slice(0, LIMIT).map(r => [r.branch, r.guests, r.guests ? money(Math.round(r.amount / r.guests), r.currency) : '—', r.receipts - r.known]) } : undefined,
    sources: [{ label: 'Kuver raporu', path: '/panel/satis-raporlari/covers' }],
    data: { guests, missing },
  };
}
