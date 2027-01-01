/**
 * Düşük puanın nedeni: görüş, verildiği masanın o andaki hesabına bağlanır; düşük puanlı hesaplarda
 * ötekilerden belirgin çok geçen ürün, saat ve mutfak beklemesi bulunur.
 *
 * Görüş kaydı hesabı tutmaz. Masa ve saatten tek hesap çıkıyorsa bağlanır, kuşkuda bağlanmaz.
 */
import { Prisma } from '@prisma/client';

import { byChance, clearlyHigher } from '../../common/chance';
import { localClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { unhappy } from './unhappy-guest';

/** Misafir ödedikten sonra bu kadar süre içinde puan verir. */
const AFTER_PAID_MIN = 30;
/** Menüyü okutan bu süre içinde sipariş verir; çok önce okutanın puanı masaya yeni oturanların sayılmaz. */
const SEATED_MIN = 30;
const DAY = 86_400_000;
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
  const enough = (g: Cause) => g.bills >= MIN_BILLS && bills.length - g.bills >= MIN_BILLS;
  const standing = <T extends Cause>(all: T[]): T[] => {
    const tried = all.filter(enough);
    return tried.filter((g) => g.low >= MIN_LOW && g.low / g.bills >= Math.max(MIN_SHARE, LIFT * (low - g.low) / (bills.length - g.bills)) && !byChance({ all: bills.length, hits: low, picked: g.bills, got: g.low }, tried.length));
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
    products: standing([...products.values()]).sort(order).slice(0, TOP),
    hours: standing([...hours].map(([from, h]) => ({ from, to: from + SLOT, ...h }))).sort(order),
    wait: wait && wait.low - wait.others >= WAIT_GAP && clearlyHigher(slow, others) ? wait : null,
  };
}

interface Entry { id: string; stars: number | null; mood: string | null }
/**
 * En uzun bekleyen ürünün gönderilmesinden hazır ya da servis edilmesine kadar geçen süre (dakika). Puan verilirken
 * ya da hesap ödenirken hâlâ hazır denmemiş ürün varsa süre bilinmez: düğmeye geç basılmış da olabilir, ürün hiç gelmemiş de.
 */
export function kitchenWait(items: { sentAt: Date | null; readyAt: Date | null; servedAt: Date | null }[], until: Date): number | null {
  let most: number | null = null;
  for (const i of items) {
    if (!i.sentAt || i.sentAt > until) continue;
    const ends = [i.readyAt, i.servedAt].flatMap((x) => (x && x >= i.sentAt! ? [+x] : []));
    if (!ends.length || Math.min(...ends) > +until) return null;
    most = Math.max(most ?? 0, Math.round((Math.min(...ends) - +i.sentAt) / 60_000));
  }
  return most;
}

/** Hesapların ürünleri ve `until` anına kadarki en uzun mutfak beklemesi (`kitchenWait`); bekleme `id` ile döner. */
export async function billParts(tx: Tx, accountId: string, bills: { id: string; ticketId: string; until: Date }[]) {
  const ticketIds = [...new Set(bills.map((p) => p.ticketId))];
  const lines = await tx.posTicketLine.findMany({
    where: { ticketId: { in: ticketIds }, removedAt: null, parentLineId: null, menuItemId: { not: null } }, orderBy: { sortOrder: 'asc' }, select: { ticketId: true, menuItemId: true, name: true },
  });
  const kitchen = new Map<string, { sentAt: Date | null; readyAt: Date | null; servedAt: Date | null }[]>();
  for (const { ticketId, ...k } of await tx.posKitchenItem.findMany({ where: { accountId, ticketId: { in: ticketIds }, voidedAt: null, sentAt: { not: null } }, select: { ticketId: true, sentAt: true, readyAt: true, servedAt: true } })) {
    const list = kitchen.get(ticketId);
    if (list) list.push(k); else kitchen.set(ticketId, [k]);
  }
  const products = new Map<string, { id: string; name: string }[]>();
  for (const l of lines) {
    const list = products.get(l.ticketId);
    if (list) list.push({ id: l.menuItemId!, name: l.name }); else products.set(l.ticketId, [{ id: l.menuItemId!, name: l.name }]);
  }
  return { products, waits: new Map(bills.map((p) => [p.id, kitchenWait(kitchen.get(p.ticketId) ?? [], p.until)])) };
}

/** `wait`: hesabın mutfakta en uzun bekleyen ürünü (`kitchenWait`). */
export interface FeedbackBill { number: number; products: string[]; wait: number | null }

export async function feedbackBills(tx: Tx, s: { accountId: string; branchId: string; timezone: string }, feedback: Entry[]) {
  const ids = feedback.map((f) => f.id);
  if (!ids.length) return { bills: new Map<string, FeedbackBill>(), causes: null };
  // Eşleştirme burada yapılır: satır güvenliği altında tarih koşulu dizine inmez, veritabanında her görüş için şubenin bütün geçmişi okunurdu.
  const rows = await tx.posQrFeedback.findMany({ where: { accountId: s.accountId, branchId: s.branchId, id: { in: ids }, tableId: { not: null } }, select: { id: true, tableId: true, sessionHash: true, createdAt: true } });
  if (!rows.length) return { bills: new Map<string, FeedbackBill>(), causes: null };
  const times = rows.map((f) => +f.createdAt);
  const opened = { gte: new Date(times.reduce((a, b) => Math.min(a, b)) - DAY), lte: new Date(times.reduce((a, b) => Math.max(a, b))) };
  const tickets = await tx.posTicket.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, tableId: { in: [...new Set(rows.map((f) => f.tableId!))] }, status: { in: ['OPEN', 'PAID'] }, openedAt: opened }, select: { id: true, tableId: true, number: true, openedAt: true, closedAt: true },
  });
  const visits = new Map((await tx.posQrVisit.groupBy({ by: ['sessionHash'], where: { accountId: s.accountId, branchId: s.branchId, sessionHash: { in: rows.map((f) => f.sessionHash) } }, _min: { createdAt: true } })).map((v) => [v.sessionHash, +v._min.createdAt!]));
  const moves = await tx.$queryRaw<{ tableId: string; at: Date }[]>(Prisma.sql`
    SELECT (e.payload #>> '{from,tableId}')::uuid AS "tableId", e.created_at AS at FROM pos_tickets t JOIN pos_ticket_events e ON e.ticket_id = t.id AND e.type IN ('MOVE_TABLE', 'MERGE_IN')
      -- Aynı masadaki iki hesap birleşince misafirin hesabı değişmez, masasında kalır.
      AND NOT (e.type = 'MERGE_IN' AND (e.payload #>> '{from,tableId}')::uuid IS NOT DISTINCT FROM t.table_id)
    WHERE t.account_id = ${s.accountId}::uuid AND t.branch_id = ${s.branchId}::uuid AND t.opened_at >= ${opened.gte.toISOString()}::timestamptz AT TIME ZONE 'UTC' AND t.opened_at <= ${opened.lte.toISOString()}::timestamptz AT TIME ZONE 'UTC'`);
  const byTable = new Map<string, typeof tickets>();
  for (const t of tickets) { const list = byTable.get(t.tableId!); if (list) list.push(t); else byTable.set(t.tableId!, [t]); }
  const pairs = rows.flatMap((f) => {
    const at = +f.createdAt, visit = visits.get(f.sessionHash);
    const found = (byTable.get(f.tableId!) ?? []).filter((t) => +t.openedAt <= at && +t.openedAt >= at - DAY && (!t.closedAt || +t.closedAt >= at - AFTER_PAID_MIN * 60_000)
      // Hesap kapandıktan sonra okutan, masaya yeni oturmuş olabilir.
      && (visit === undefined || (+t.openedAt <= visit + SEATED_MIN * 60_000 && (!t.closedAt || visit <= +t.closedAt)))
      // Hesabı başka masaya taşınan ya da başka hesapla birleşen misafirin puanı eski masaya oturanlara yazılmaz.
      && !moves.some((m) => m.tableId === f.tableId && +m.at <= at && +m.at >= (visit ?? +t.openedAt)));
    if (found.length !== 1) return [];
    const [t] = found;
    return [{ id: f.id, ticketId: t!.id, number: t!.number, openedAt: t!.openedAt, until: t!.closedAt && +t!.closedAt < at ? t!.closedAt : f.createdAt }];
  });
  const { waits, products: byTicket } = await billParts(tx, s.accountId, pairs);
  const byId = new Map(feedback.map((f) => [f.id, f]));
  // Aynı masadan birkaç kişi puan verirse hesap bir kez sayılır; biri mutsuzsa düşüktür.
  const bills = new Map<string, Bill>();
  for (const p of pairs) {
    const f = byId.get(p.id)!;
    if (f.stars === null && f.mood === null) continue;
    bills.set(p.ticketId, {
      low: unhappy(f) || !!bills.get(p.ticketId)?.low, products: byTicket.get(p.ticketId) ?? [],
      hour: Math.floor(localClock(p.openedAt, s.timezone).minute / 60), wait: waits.get(p.id) ?? null,
    });
  }
  return {
    bills: new Map<string, FeedbackBill>(pairs.map((p) => [p.id, { number: p.number, products: [...new Set((byTicket.get(p.ticketId) ?? []).map((x) => x.name))], wait: waits.get(p.id) ?? null }])),
    causes: lowScores([...bills.values()]),
  };
}
