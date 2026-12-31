/**
 * Müşteri uygulaması raporunun sayıları (panel raporu, dosyası ve e-posta özeti
 * aynı tanımları kullanır).
 *
 * Uygulama siparişinin tutarı satış raporuyla aynı kuraldır: tamamlanan satışın
 * cirosu (ciro dışı tutar hariç) satışın kayıtlı iş gününde, iadesi iadenin iş
 * gününde eksi yazılır; iptal edilen sipariş sayılmaz. Henüz ödenmemiş adisyon
 * satış raporunda olmadığı için ayrı alandadır (`openOrderTotal`); eski
 * `inAppOrderTotal` ikisinin toplamıdır. Birleştirilen adisyonda son adisyona
 * bakılır, aynı adisyondaki iki sipariş tutarı bir kez sayılır.
 *
 * Etkin üye, kurulum, bildirim, hediye ve değerlendirme şubeye bağlı değildir:
 * işletmenin saatindeki takvim gününe yazılır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { labelText } from '../i18n/label-text';
import { COLLECT_METHOD_LABEL, type CollectMethod } from '../pos/accounts';
import { bucketKey, buckets, type BucketSize } from '../reports/buckets';
import { ITEM_UNITS } from '../sales/item-units';

/** Günler toplanınca dönemi veren sayılar. */
export const ADDITIVE = [
  'newUsers', 'installs', 'notificationsSent', 'notificationsOpened', 'storyViews',
  'inAppOrders', 'cancelledOrders', 'inAppSales', 'inAppRefunds', 'openOrders', 'openOrderTotal', 'inAppOrderTotal',
  'giftsRedeemed', 'ratings', 'stars', 'payments', 'paymentTotal', 'paymentRefunds', 'paymentRefundTotal',
] as const;
export type Metric = (typeof ADDITIVE)[number];
export type Figures = Record<Metric, number>;
export interface DayFigures extends Figures {
  day: string;
  activeMembers: number;
}

const zero = (): Figures => Object.fromEntries(ADDITIVE.map((k) => [k, 0])) as Figures;
export const sumFigures = (rows: Figures[]): Figures => rows.reduce((a, r) => { for (const k of ADDITIVE) a[k] += r[k]; return a; }, zero());

/** Şubelerin saat dilimi ve gün dönümü. Şubesi bilinmeyen kayıt işletmenin takvim günündedir. */
const CLOCK = (businessId: string) => Prisma.sql`clock AS (
  SELECT br.id, COALESCE(br.timezone, b.timezone) AS tz, COALESCE(br.day_cutoff_hour, CASE WHEN g.close_hour < g.open_hour THEN g.close_hour END, 0) AS cutoff
  FROM branches br JOIN businesses b ON b.id = br.business_id LEFT JOIN branch_sales_targets g ON g.branch_id = br.id
  WHERE br.business_id = ${businessId}::uuid)`;
/** `sale_set_business_date` ile aynı kural: şubenin kesim saati, sonra önceki günün hâlâ açık kasası. */
const WORKDAY = (at: Prisma.Sql, account: Prisma.Sql, c: Prisma.Sql, tz: string) => Prisma.sql`(SELECT CASE WHEN ${c}.id IS NOT NULL AND pos_previous_till(${account}, ${c}.id, w.d, ${at} AT TIME ZONE 'UTC') THEN w.d - 1 ELSE w.d END
  FROM (SELECT (((${at} AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(${c}.tz, ${tz})) - make_interval(hours => COALESCE(${c}.cutoff, 0)))::date AS d) w)`;

/** İşletmenin (`ids` verilirse yalnız o) uygulama siparişleri: son adisyonu, durumu ve iş günü. */
const ORDERS = (businessId: string, tz: string, ids?: string[]) => Prisma.sql`${CLOCK(businessId)},
  own AS (
    SELECT m.id, m.account_id, m.member_id, m.branch_id, m.ticket_id, m.created_at, q.status AS request
    FROM mobile_orders m LEFT JOIN pos_qr_requests q ON q.id = m.qr_request_id WHERE m.business_id = ${businessId}::uuid ${ids ? Prisma.sql`AND m.id = ANY(${ids}::uuid[])` : Prisma.empty}),
  chain AS (
    SELECT o.id AS order_id, o.ticket_id, 0 AS depth FROM own o
    UNION ALL
    SELECT c.order_id, t.merged_into_id, c.depth + 1 FROM chain c JOIN pos_tickets t ON t.id = c.ticket_id
    WHERE t.status = 'MERGED' AND t.merged_into_id IS NOT NULL AND c.depth < 20),
  orders AS (
    SELECT o.id, o.member_id, t.id AS ticket_id, t.number, t.total AS ticket_total, s.id AS sale_id, s.receipt_no,
      s.total - s.non_revenue_total AS revenue, s.sold_at, s.staff_name, s.staff_membership_id,
      CASE WHEN o.request = 'REJECTED' OR t.status = 'CANCELLED' THEN 'CANCELLED' WHEN t.status = 'OPEN' THEN 'OPEN' ELSE 'DONE' END AS state,
      CASE WHEN t.status IN ('OPEN', 'CANCELLED') OR s.id IS NULL THEN ${WORKDAY(Prisma.sql`o.created_at`, Prisma.sql`o.account_id`, Prisma.sql`c`, tz)} ELSE s.business_date END AS day
    FROM own o JOIN chain x ON x.order_id = o.id JOIN pos_tickets t ON t.id = x.ticket_id AND (t.status <> 'MERGED' OR t.merged_into_id IS NULL)
      LEFT JOIN clock c ON c.id = o.branch_id
      LEFT JOIN sales s ON s.id = t.sale_id AND s.type = 'SALE' AND s.status = 'COMPLETED')`;

const range = (col: Prisma.Sql, from: string, to: string) => Prisma.sql`${col} BETWEEN ${from}::date AND ${to}::date`;
/** Yerel gün ve iş günü süzgeci dizini kullanamaz; anı iki gün payla daraltır. */
const near = (col: string, from: string, to: string) => Prisma.sql`${Prisma.raw(col)} >= ${from}::date - 2 AND ${Prisma.raw(col)} < ${to}::date + 3`;

/** `from`..`to` (dahil) aralığının günlük sayıları; hareketsiz gün de gelir. */
export async function dailyFigures(tx: Tx, businessId: string, tz: string, from: string, to: string): Promise<DayFigures[]> {
  const local = (col: string) => Prisma.sql`((${Prisma.raw(col)} AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date`;
  const own = Prisma.sql`business_id = ${businessId}::uuid`;
  // Sorgu çok parçalıdır: derlemesi, çalışmasından uzun sürer.
  await tx.$executeRaw`SET LOCAL jit = off`;
  const rows = await tx.$queryRaw<{ day: string; metric: Metric | 'activeMembers'; value: number }[]>(Prisma.sql`
    WITH RECURSIVE ${ORDERS(businessId, tz)},
    live AS (SELECT DISTINCT ON (ticket_id) ticket_id, state, ticket_total, sale_id, revenue, day FROM orders WHERE state <> 'CANCELLED' ORDER BY ticket_id, day, id),
    paid AS (${PAYMENTS(businessId, tz, from, to)}),
    x AS (
      SELECT day, 'inAppOrders' AS metric, 1::float8 AS value FROM orders WHERE state <> 'CANCELLED'
      UNION ALL SELECT day, 'cancelledOrders', 1 FROM orders WHERE state = 'CANCELLED'
      UNION ALL SELECT day, 'openOrders', 1 FROM orders WHERE state = 'OPEN'
      UNION ALL SELECT day, 'openOrderTotal', ticket_total FROM live WHERE state = 'OPEN'
      UNION ALL SELECT day, 'inAppSales', revenue FROM live WHERE state = 'DONE' AND sale_id IS NOT NULL
      UNION ALL SELECT s.business_date, 'inAppRefunds', s.total - s.non_revenue_total
        FROM live l JOIN pos_refunds r ON r.ticket_id = l.ticket_id JOIN sales s ON s.id = r.sale_id AND s.type = 'RETURN' AND s.status = 'COMPLETED'
      UNION ALL SELECT day, CASE kind WHEN 'PAYMENT' THEN 'payments' ELSE 'paymentRefunds' END, 1 FROM paid WHERE kind IN ('PAYMENT', 'REFUND')
      UNION ALL SELECT day, CASE kind WHEN 'PAYMENT' THEN 'paymentTotal' ELSE 'paymentRefundTotal' END, amount FROM paid WHERE kind IN ('PAYMENT', 'REFUND')
      UNION ALL SELECT day, 'activeMembers', 1 FROM mobile_activity_days WHERE ${own} AND ${range(Prisma.sql`day`, from, to)}
      UNION ALL SELECT MIN(day), 'newUsers', 1 FROM mobile_activity_days WHERE ${own} GROUP BY member_id
      UNION ALL SELECT day, 'storyViews', views FROM mobile_content_view_days WHERE ${own} AND ${range(Prisma.sql`day`, from, to)}
      UNION ALL SELECT ${local('created_at')}, 'installs', 1 FROM mobile_push_subscriptions WHERE ${own} AND ${near('created_at', from, to)}
      UNION ALL SELECT ${local('created_at')}, 'notificationsSent', 1 FROM mobile_push_deliveries WHERE ${own} AND status = 'SENT' AND ${near('created_at', from, to)}
      UNION ALL SELECT ${local('created_at')}, 'notificationsOpened', 1 FROM mobile_push_deliveries WHERE ${own} AND status = 'SENT' AND opened_at IS NOT NULL AND ${near('created_at', from, to)}
      UNION ALL SELECT ${local('closed_at')}, 'giftsRedeemed', 1 FROM mobile_gift_redemptions WHERE ${own} AND status = 'REDEEMED' AND ${near('closed_at', from, to)}
      UNION ALL SELECT ${local('created_at')}, 'ratings', 1 FROM mobile_ratings WHERE ${own} AND ${near('created_at', from, to)}
      UNION ALL SELECT ${local('created_at')}, 'stars', stars FROM mobile_ratings WHERE ${own} AND ${near('created_at', from, to)}
    )
    SELECT day::text AS day, metric, SUM(value)::float8 AS value FROM x WHERE ${range(Prisma.sql`day`, from, to)} GROUP BY 1, 2`);
  const days = new Map<string, DayFigures>(buckets(new Date(from), new Date(to), 'day').map((b) => [b.key, { day: b.key, activeMembers: 0, ...zero() }]));
  for (const r of rows) days.get(r.day)![r.metric] = r.value;
  for (const d of days.values()) d.inAppOrderTotal = d.inAppSales - d.inAppRefunds + d.openOrderTotal;
  return [...days.values()];
}

/**
 * Uygulamadan alınan ödemeler ve iadeleri, şubenin iş gününde. Alınıp sonradan
 * kapatılan ödeme (REFUNDED, CANCELLED) alınmış sayılır; geri verilen tutar iade
 * satırındadır. İade satırı tutulmadan önceki kapanışta eksik kalan tutar kapanış
 * gününün iadesidir. Bankadan sonucu gelmeyen iade beklemededir, toplama girmez.
 */
const PAYMENTS = (businessId: string, tz: string, from: string, to: string) => Prisma.sql`
  SELECT p.id, p.member_id, k.kind, k.amount, ${WORKDAY(Prisma.sql`k.at`, Prisma.sql`p.account_id`, Prisma.sql`c`, tz)} AS day
  FROM mobile_payments p
    LEFT JOIN (SELECT DISTINCT ON (payment_id) payment_id, branch_id FROM mobile_orders WHERE business_id = ${businessId}::uuid AND payment_id IS NOT NULL ORDER BY payment_id, created_at) o ON o.payment_id = p.id
    LEFT JOIN pos_tickets t ON t.id = p.ticket_id
    LEFT JOIN clock c ON c.id = COALESCE(o.branch_id, t.branch_id)
    CROSS JOIN LATERAL (
      SELECT 'PAYMENT' AS kind, p.amount, p.created_at AS at
      UNION ALL SELECT CASE WHEN r.status = 'DONE' THEN 'REFUND' ELSE 'REFUND_PENDING' END, r.amount, COALESCE(r.settled_at, r.created_at) FROM mobile_payment_refunds r WHERE r.payment_id = p.id AND r.status <> 'CANCELLED'
      UNION ALL SELECT 'REFUND', p.amount - e.done, COALESCE(p.closed_at, p.created_at)
        FROM (SELECT COALESCE(SUM(r.amount), 0)::int AS done FROM mobile_payment_refunds r WHERE r.payment_id = p.id AND r.status <> 'CANCELLED') e
        WHERE p.status IN ('REFUNDED', 'CANCELLED') AND e.done < p.amount
    ) k
  WHERE p.business_id = ${businessId}::uuid AND p.status IN ('PAID', 'REFUNDED', 'CANCELLED') AND ${near('k.at', from, to)}`;

/** Dönemde uygulamayı kullanan üye (tekil). Gruplarda da tekildir: günlerin toplamı değildir. */
export async function activeMembers(tx: Tx, businessId: string, from: string, to: string, size?: BucketSize): Promise<Map<string, number>> {
  const key = size === 'year' ? Prisma.sql`to_char(day, 'YYYY')` : size === 'month' ? Prisma.sql`to_char(day, 'YYYY-MM')` : size === 'week' ? Prisma.sql`date_trunc('week', day)::date::text` : size === 'day' ? Prisma.sql`day::text` : Prisma.sql`'all'`;
  const rows = await tx.$queryRaw<{ key: string; n: number }[]>(Prisma.sql`SELECT ${key} AS key, COUNT(DISTINCT member_id)::int AS n FROM mobile_activity_days
    WHERE business_id = ${businessId}::uuid AND ${range(Prisma.sql`day`, from, to)} GROUP BY 1`);
  return new Map(rows.map((r) => [r.key, r.n]));
}

/** Günleri gün, hafta, ay ya da yıla toplar. Kenardaki hafta, ay ve yıl dönemin içinde kalan kısmıdır. */
export async function groupFigures(tx: Tx, businessId: string, daily: DayFigures[], size: BucketSize) {
  const first = daily[0].day;
  const last = daily[daily.length - 1].day;
  const active = await activeMembers(tx, businessId, first, last, size);
  return buckets(new Date(first), new Date(last), size).map((b) => {
    const { stars, ...sum } = sumFigures(daily.filter((d) => bucketKey(d.day, size) === b.key));
    return { key: b.key, from: b.from, to: b.to, activeMembers: active.get(b.key) ?? 0, ...sum, ratingAvg: sum.ratings ? stars / sum.ratings : null };
  });
}

/** Uygulama ödemelerinin dönem özeti. */
export async function paymentSummary(tx: Tx, businessId: string, tz: string, from: string, to: string) {
  const [r] = await tx.$queryRaw<{ count: number; amount: number; payers: number; refunds: number; refunded: number; pending: number; pending_amount: number }[]>(Prisma.sql`
    WITH ${CLOCK(businessId)}, paid AS (${PAYMENTS(businessId, tz, from, to)})
    SELECT COUNT(*) FILTER (WHERE kind = 'PAYMENT')::int AS count, COALESCE(SUM(amount) FILTER (WHERE kind = 'PAYMENT'), 0)::float8 AS amount,
      COUNT(DISTINCT member_id) FILTER (WHERE kind = 'PAYMENT')::int AS payers,
      COUNT(*) FILTER (WHERE kind = 'REFUND')::int AS refunds, COALESCE(SUM(amount) FILTER (WHERE kind = 'REFUND'), 0)::float8 AS refunded,
      COUNT(*) FILTER (WHERE kind = 'REFUND_PENDING')::int AS pending, COALESCE(SUM(amount) FILTER (WHERE kind = 'REFUND_PENDING'), 0)::float8 AS pending_amount
    FROM paid WHERE ${range(Prisma.sql`day`, from, to)}`);
  return {
    count: r.count, total: r.amount, payers: r.payers, average: r.count ? Math.round(r.amount / r.count) : null,
    refunds: r.refunds, refundTotal: r.refunded, net: r.amount - r.refunded, pendingRefunds: r.pending, pendingRefundTotal: r.pending_amount,
  };
}

/**
 * Ön ödemeli ve hediye kartların dönemdeki hareketi ile bugün kartlarda duran para. Geri alınan yükleme
 * ve iade düşülür; bedelsiz verilen bakiye yüklemeden ayrıdır (hediye kartı sayfasıyla aynı tanım).
 */
export async function prepaidSummary(tx: Tx, businessId: string, from: string, to: string) {
  const [r] = await tx.$queryRaw<{ loads: number; loaded: number; granted: number; spent: number; balance: number; cards: number }[]>(Prisma.sql`
    SELECT m.*, c.* FROM (
      SELECT (COUNT(*) FILTER (WHERE kind = 'LOAD') - COUNT(*) FILTER (WHERE kind = 'LOAD_BACK'))::int AS loads,
        COALESCE(SUM(amount) FILTER (WHERE kind IN ('LOAD', 'LOAD_BACK')), 0)::float8 AS loaded,
        COALESCE(SUM(amount) FILTER (WHERE kind IN ('GRANT', 'RESET')), 0)::float8 AS granted,
        COALESCE(-SUM(amount) FILTER (WHERE kind IN ('SPEND', 'RETURN')), 0)::float8 AS spent
      FROM pos_gift_card_entries WHERE business_id = ${businessId}::uuid AND ${range(Prisma.sql`business_date`, from, to)}) m,
      (SELECT COALESCE(SUM(balance), 0)::float8 AS balance, COUNT(*) FILTER (WHERE balance > 0)::int AS cards FROM pos_gift_cards WHERE business_id = ${businessId}::uuid) c`);
  return r;
}

/** Kart yüklemeleri ödeme yöntemine göre: dönem toplamı ve gün, hafta, ay ya da yıl satırları. Geri alınan yükleme kendi yönteminden düşer. */
export async function cardLoads(tx: Tx, businessId: string, from: string, to: string, size: BucketSize) {
  const rows = await tx.$queryRaw<{ day: string; method: string | null; loads: number; amount: number }[]>(Prisma.sql`
    SELECT business_date::text AS day, method, (COUNT(*) FILTER (WHERE kind = 'LOAD') - COUNT(*) FILTER (WHERE kind = 'LOAD_BACK'))::int AS loads, SUM(amount)::float8 AS amount
    FROM pos_gift_card_entries WHERE business_id = ${businessId}::uuid AND kind IN ('LOAD', 'LOAD_BACK') AND ${range(Prisma.sql`business_date`, from, to)} GROUP BY 1, 2`);
  const sum = (list: typeof rows) => ({ loads: list.reduce((a, r) => a + r.loads, 0), amount: list.reduce((a, r) => a + r.amount, 0) });
  const methods = [...new Set(rows.map((r) => r.method))]
    .map((method) => ({ method, label: labelText(method ? COLLECT_METHOD_LABEL[method as CollectMethod] ?? method : 'Yöntemi yazılmamış'), ...sum(rows.filter((r) => r.method === method)) }))
    .sort((a, b) => b.amount - a.amount || String(a.method).localeCompare(String(b.method)));
  return {
    methods,
    groups: buckets(new Date(from), new Date(to), size).map((b) => {
      const own = rows.filter((r) => bucketKey(r.day, size) === b.key);
      return { key: b.key, from: b.from, to: b.to, ...sum(own), methods: methods.map(({ method }) => ({ method, ...sum(own.filter((r) => r.method === method)) })) };
    }),
  };
}

/** Uygulama siparişlerinin adisyonlarında bırakılan bahşiş, satışın iş gününde ve şube şube; ortak adisyon bir kez sayılır. */
export async function tipSummary(tx: Tx, businessId: string, tz: string, from: string, to: string) {
  const branches = await tx.$queryRaw<{ branchId: string; name: string; total: number; count: number }[]>(Prisma.sql`
    WITH RECURSIVE ${ORDERS(businessId, tz)},
    live AS (SELECT DISTINCT ON (ticket_id) ticket_id, day FROM orders WHERE state = 'DONE' AND sale_id IS NOT NULL ORDER BY ticket_id, day, id)
    SELECT b.id::text AS "branchId", b.name, SUM(t.tip_total)::float8 AS total, COUNT(*)::int AS count
    FROM live l JOIN pos_tickets t ON t.id = l.ticket_id JOIN branches b ON b.id = t.branch_id
    WHERE t.tip_total > 0 AND ${range(Prisma.sql`l.day`, from, to)} GROUP BY b.id, b.name ORDER BY total DESC, b.name`);
  return { total: branches.reduce((a, b) => a + b.total, 0), count: branches.reduce((a, b) => a + b.count, 0), branches };
}

/** Uygulama siparişlerinde satılan ürünler, iadesi düşülmüş; çok satan önce. Ortak adisyon bir kez sayılır, ciro dışı satırın tutarı yazılmaz. */
export async function appProducts(tx: Tx, businessId: string, tz: string, from: string, to: string): Promise<{ product: string; quantity: number; revenue: number }[]> {
  return tx.$queryRaw(Prisma.sql`
    WITH RECURSIVE ${ORDERS(businessId, tz)},
    live AS (SELECT DISTINCT ON (ticket_id) ticket_id, sale_id, day FROM orders WHERE state = 'DONE' AND sale_id IS NOT NULL ORDER BY ticket_id, day, id),
    moves AS (
      SELECT sale_id, day, 1 AS sign FROM live
      UNION ALL SELECT s.id, s.business_date, -1 FROM live l JOIN pos_refunds r ON r.ticket_id = l.ticket_id JOIN sales s ON s.id = r.sale_id AND s.type = 'RETURN' AND s.status = 'COMPLETED')
    SELECT i.name AS product, SUM(m.sign * ${ITEM_UNITS})::float8 AS quantity, SUM(m.sign * CASE WHEN i.non_revenue THEN 0 ELSE i.total END)::float8 AS revenue
    FROM moves m JOIN sale_items i ON i.sale_id = m.sale_id WHERE ${range(Prisma.sql`m.day`, from, to)}
    GROUP BY i.name HAVING SUM(m.sign * ${ITEM_UNITS}) > 0 ORDER BY quantity DESC, revenue DESC, product`);
}

/** Uygulamayı kullanan üyelerin dönemdeki ilk satışını yapan personel: üye başına ilk tamamlanmış satış, satışın iş gününde. */
export async function firstSaleStaff(tx: Tx, businessId: string, tz: string, from: string, to: string) {
  const rows = await tx.$queryRaw<{ membership_id: string | null; name: string | null; count: number }[]>(Prisma.sql`
    WITH RECURSIVE ${ORDERS(businessId, tz)},
    linked AS (
      SELECT member_id, sale_id FROM orders WHERE state = 'DONE' AND sale_id IS NOT NULL
      UNION SELECT l.member_id, l.sale_id FROM loyalty_transactions l WHERE l.business_id = ${businessId}::uuid AND l.sale_id IS NOT NULL AND l.reversed_at IS NULL),
    firsts AS (
      SELECT DISTINCT ON (l.member_id) l.member_id, s.business_date, s.staff_membership_id, NULLIF(TRIM(s.staff_name), '') AS staff_name
      FROM linked l JOIN sales s ON s.id = l.sale_id AND s.business_id = ${businessId}::uuid AND s.type = 'SALE' AND s.status = 'COMPLETED'
      WHERE EXISTS (SELECT 1 FROM mobile_activity_days a WHERE a.member_id = l.member_id)
      ORDER BY l.member_id, s.sold_at, s.id)
    SELECT f.staff_membership_id::text AS membership_id, MAX(COALESCE(u.full_name, f.staff_name)) AS name, COUNT(*)::int AS count
    FROM firsts f LEFT JOIN memberships m ON m.id = f.staff_membership_id LEFT JOIN users u ON u.id = m.user_id
    WHERE ${range(Prisma.sql`f.business_date`, from, to)}
    GROUP BY f.staff_membership_id, CASE WHEN f.staff_membership_id IS NULL THEN f.staff_name END
    ORDER BY count DESC, name NULLS LAST`);
  return { total: rows.reduce((a, r) => a + r.count, 0), items: rows.map((r) => ({ membershipId: r.membership_id, staffName: r.name, count: r.count })) };
}

/** Değerlendirilen sipariş ve ziyaretlerin fişi. */
export async function ratingReceipts(tx: Tx, businessId: string, tz: string, rows: { kind: string; refId: string }[]) {
  const refs = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => r.refId);
  const found = await tx.$queryRaw<{ ref: string; sale_id: string | null; ticket_id: string | null; receipt_no: string | null; number: number | null }[]>(Prisma.sql`
    WITH RECURSIVE ${ORDERS(businessId, tz, refs('ORDER'))}
    SELECT id::text AS ref, sale_id::text, ticket_id::text, receipt_no, number FROM orders
    UNION ALL SELECT s.id::text, s.id::text, t.id::text, s.receipt_no, t.number FROM sales s LEFT JOIN pos_tickets t ON t.account_id = s.account_id AND t.sale_id = s.id
      WHERE s.business_id = ${businessId}::uuid AND s.id = ANY(${refs('VISIT')}::uuid[])`);
  return new Map(found.map((f) => [f.ref, { saleId: f.sale_id, ticketId: f.ticket_id, receiptNo: f.receipt_no, ticketNumber: f.number }]));
}

const RATING_PRODUCTS = 8;

/** Değerlendirilen fişlerin bahşişi, fişin kendi para biriminde; bahşişsiz fiş yazılmaz. */
export async function ratingTips(tx: Tx, saleIds: string[]) {
  const rows = saleIds.length ? await tx.sale.findMany({ where: { id: { in: saleIds }, tipTotal: { gt: 0 } }, select: { id: true, tipTotal: true, currency: true } }) : [];
  return new Map(rows.map((s) => [s.id, { amount: s.tipTotal, currency: s.currency }]));
}

/** Değerlendirilen fişlerin ürünleri, alınış sırasıyla; fiş başına en çok 8 ayrı ad. */
export async function ratingProducts(tx: Tx, saleIds: string[]) {
  const out = new Map<string, string[]>();
  if (!saleIds.length) return out;
  for (const i of await tx.saleItem.findMany({ where: { saleId: { in: saleIds } }, orderBy: { lineNo: 'asc' }, select: { saleId: true, name: true } })) {
    const names = out.get(i.saleId) ?? [];
    if (names.length < RATING_PRODUCTS && !names.includes(i.name)) names.push(i.name);
    out.set(i.saleId, names);
  }
  return out;
}
