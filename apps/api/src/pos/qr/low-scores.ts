/**
 * Düşük puanın nedeni: görüş, verildiği masanın o andaki hesabına bağlanır; düşük puanlı hesaplarda
 * ötekilerden belirgin çok geçen ürün, saat ve mutfak beklemesi bulunur.
 *
 * Görüş kaydı hesabı tutmaz. Masa ve saatten tek hesap çıkıyorsa bağlanır, kuşkuda bağlanmaz.
 */
import { Prisma } from '@prisma/client';

import { localClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { unhappy } from './unhappy-guest';

/** Misafir ödedikten sonra bu kadar süre içinde puan verir. */
const AFTER_PAID_MIN = 30;
/** Menüyü okutan bu süre içinde sipariş verir; çok önce okutanın puanı masaya yeni oturanların sayılmaz. */
const SEATED_MIN = 30;
/** Birkaç hesapla neden aranmaz. */
const MIN_BILLS = 5, MIN_LOW = 3;
/** Düşük puan oranı ötekilerin en az bu kadar katı ve en az beşte bir olmalı. */
const LIFT = 2, MIN_SHARE = 0.2;
const TOP = 5;
/** Saatler üçer saatlik dilimlerde sayılır. */
const SLOT = 3;
/** Bu kadar dakikadan az fark bekleme sayılmaz. */
const WAIT_GAP = 5;

export interface Bill { low: boolean; products: { id: string; name: string }[]; hour: number; wait: number | null }
interface Cause { bills: number; low: number }
export interface LowScores extends Cause { products: ({ itemId: string; name: string } & Cause)[]; hours: ({ from: number; to: number } & Cause)[]; wait: { low: number; others: number } | null }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };

/** Saf hesap. Düşük puanlı hesap azsa `null`. */
export function lowScores(bills: Bill[]): LowScores | null {
  const low = bills.filter((b) => b.low).length;
  if (low < MIN_LOW) return null;
  const stands = (g: Cause) => {
    const rest = bills.length - g.bills;
    if (g.bills < MIN_BILLS || g.low < MIN_LOW || rest < MIN_BILLS) return false;
    return g.low / g.bills >= Math.max(MIN_SHARE, LIFT * (low - g.low) / rest);
  };
  const order = (a: Cause, b: Cause) => b.low / b.bills - a.low / a.bills || b.low - a.low;
  const products = new Map<string, { itemId: string; name: string } & Cause>(), hours = new Map<number, Cause>();
  for (const b of bills) {
    for (const p of new Map(b.products.map((x) => [x.id, x])).values()) {
      const g = products.get(p.id) ?? { itemId: p.id, name: p.name, bills: 0, low: 0 };
      products.set(p.id, { ...g, bills: g.bills + 1, low: g.low + +b.low });
    }
    const from = Math.floor(b.hour / SLOT) * SLOT, h = hours.get(from) ?? { bills: 0, low: 0 };
    hours.set(from, { bills: h.bills + 1, low: h.low + +b.low });
  }
  const waits = (isLow: boolean) => bills.flatMap((b) => (b.low === isLow && b.wait !== null ? [b.wait] : []));
  const slow = waits(true), others = waits(false);
  const wait = slow.length >= MIN_LOW && others.length >= MIN_BILLS ? { low: median(slow), others: median(others) } : null;
  return {
    bills: bills.length, low,
    products: [...products.values()].filter(stands).sort(order).slice(0, TOP),
    hours: [...hours].map(([from, h]) => ({ from, to: from + SLOT, ...h })).filter(stands).sort(order),
    wait: wait && wait.low - wait.others >= WAIT_GAP ? wait : null,
  };
}

interface Entry { id: string; stars: number | null; mood: string | null }
/** `wait`: hesabın mutfakta en uzun bekleyen ürünü, gönderilmesinden hazır olmasına kadar (dakika). */
export interface FeedbackBill { number: number; products: string[]; wait: number | null }

export async function feedbackBills(tx: Tx, s: { accountId: string; branchId: string; timezone: string }, feedback: Entry[]) {
  const ids = feedback.map((f) => f.id);
  if (!ids.length) return { bills: new Map<string, FeedbackBill>(), causes: null };
  const pairs = await tx.$queryRaw<{ id: string; ticketId: string; number: number; openedAt: Date }[]>(Prisma.sql`
    WITH f AS (SELECT id, table_id, session_hash, created_at FROM pos_qr_feedback WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid AND id = ANY(${ids}::uuid[]) AND table_id IS NOT NULL),
      v AS (SELECT session_hash, min(created_at) AS at FROM pos_qr_visits WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid AND session_hash IN (SELECT session_hash FROM f) GROUP BY 1),
      moved AS MATERIALIZED (SELECT (e.payload #>> '{from,tableId}')::uuid AS table_id, e.created_at FROM pos_tickets t JOIN pos_ticket_events e ON e.ticket_id = t.id AND e.type = 'MOVE_TABLE'
        WHERE t.account_id = ${s.accountId}::uuid AND t.branch_id = ${s.branchId}::uuid AND t.opened_at >= (SELECT min(created_at) FROM f) - interval '1 day' AND t.opened_at <= (SELECT max(created_at) FROM f))
    SELECT f.id, (array_agg(t.id))[1] AS "ticketId", min(t.number)::int AS number, min(t.opened_at) AS "openedAt"
    FROM f LEFT JOIN v ON v.session_hash = f.session_hash
    JOIN pos_tickets t ON t.table_id = f.table_id AND t.account_id = ${s.accountId}::uuid AND t.status IN ('OPEN', 'PAID') AND t.opened_at <= f.created_at
      AND (t.closed_at IS NULL OR t.closed_at >= f.created_at - make_interval(mins => ${AFTER_PAID_MIN}::int))
      AND (v.at IS NULL OR t.opened_at <= v.at + make_interval(mins => ${SEATED_MIN}::int))
    -- Hesabı başka masaya taşınan misafirin puanı eski masaya oturanlara yazılmaz.
    WHERE NOT EXISTS (SELECT 1 FROM moved m WHERE m.table_id = f.table_id AND m.created_at <= f.created_at AND m.created_at >= COALESCE(v.at, t.opened_at))
    GROUP BY f.id HAVING count(*) = 1`);
  const ticketIds = [...new Set(pairs.map((p) => p.ticketId))];
  const lines = await tx.posTicketLine.findMany({
    where: { ticketId: { in: ticketIds }, removedAt: null, parentLineId: null, menuItemId: { not: null } }, orderBy: { sortOrder: 'asc' }, select: { ticketId: true, menuItemId: true, name: true },
  });
  const waits = new Map((await tx.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`
    SELECT ticket_id AS id, round(max(extract(epoch FROM ready_at - sent_at)) / 60)::int AS n FROM pos_kitchen_items
    WHERE account_id = ${s.accountId}::uuid AND ticket_id = ANY(${ticketIds}::uuid[]) AND voided_at IS NULL AND ready_at >= sent_at GROUP BY 1`)).map((w) => [w.id, w.n]));
  const byTicket = new Map<string, { id: string; name: string }[]>();
  for (const l of lines) byTicket.set(l.ticketId, [...byTicket.get(l.ticketId) ?? [], { id: l.menuItemId!, name: l.name }]);
  const byId = new Map(feedback.map((f) => [f.id, f]));
  // Aynı masadan birkaç kişi puan verirse hesap bir kez sayılır; biri mutsuzsa düşüktür.
  const bills = new Map<string, Bill>();
  for (const p of pairs) {
    const f = byId.get(p.id)!;
    if (f.stars === null && f.mood === null) continue;
    bills.set(p.ticketId, {
      low: unhappy(f) || !!bills.get(p.ticketId)?.low, products: byTicket.get(p.ticketId) ?? [],
      hour: Math.floor(localClock(p.openedAt, s.timezone).minute / 60), wait: waits.get(p.ticketId) ?? null,
    });
  }
  return {
    bills: new Map<string, FeedbackBill>(pairs.map((p) => [p.id, { number: p.number, products: [...new Set((byTicket.get(p.ticketId) ?? []).map((x) => x.name))], wait: waits.get(p.ticketId) ?? null }])),
    causes: lowScores([...bills.values()]),
  };
}
