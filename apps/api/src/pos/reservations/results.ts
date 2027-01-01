/**
 * Rezervasyonların sonucu: kaçı geldi, kaçı gelmedi, en çok hangi grupta gelinmiyor, sıradan kaçı vazgeçti.
 * Kapıdan sıraya giren rezervasyon sayılmaz. Gelmeme, yetkili (POS_GUEST_HISTORY) olmayana gösterilmez.
 */
import { Prisma } from '@prisma/client';

import { byChance } from '../../common/chance';
import { addDays, localClock } from '../../common/clock';
import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
import { guestStats, guestPhone } from './guests';
import { type BranchScope, liveTickets } from './holds';
import { businessDayOf, dayRange, minutesBetween } from './time';

export const RESULT_DAYS = 90;
/** Aranacak misafirler bu kadar gün ileriye bakar. */
const AHEAD_DAYS = 7;
const CALL_LIMIT = 30;
/** Grup bu kadar sonuçlanmış kayıtla konuşur. */
export const MIN_GROUP = 10;
const MIN_MISSED = 3;
/** Genel oranın bu kadar katı "çok" sayılır. */
const OFTEN = 1.5;
const WORST = 4;
/** Sonucu işaretlenmeyenler sonuçlananların bu payını geçerse oran yazılmaz: masası doğrudan açılan misafir işaretsiz kalır, oran şişer. */
const UNMARKED = 0.2;

export interface ResultRow {
  status: string;
  partySize: number;
  startsAt: Date; endsAt: Date; createdAt: Date; seatedAt: Date | null;
  online: boolean;
  queued: boolean;
  /** Oturdu ama adisyonu iptal edildi. */
  undone?: boolean;
}
export type GroupKind = 'LEAD' | 'SOURCE' | 'PARTY' | 'DAY' | 'HOUR';
export interface ResultGroup { kind: GroupKind; key: string; total: number; noShow: number }

const middle = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : null);
const weekday = (day: string) => String(new Date(`${day}T00:00:00Z`).getUTCDay() || 7);

export function summarize(rows: ResultRow[], o: { now: Date; timeZone: string; dayShift: number }) {
  const out = { came: 0, guests: 0, noShow: 0, lostGuests: 0, cancelled: 0, unmarked: 0 };
  const waits: number[] = [], groups = new Map<string, ResultGroup>();
  let left = 0, waiting = 0;
  const dayOf = (c: { day: string; minute: number }) => (c.minute < o.dayShift ? addDays(c.day, -1) : c.day);
  for (const r of rows) {
    if (r.undone) continue;
    if (r.queued || r.status === 'WAITING') {
      if (r.status === 'SEATED') waits.push(Math.max(0, minutesBetween(r.createdAt, r.seatedAt ?? r.startsAt)));
      // Masası doğrudan açılan misafir de sırada bekliyor kalır: çıktı sayılmaz.
      else if (['WAITING', 'CONFIRMED'].includes(r.status)) waiting += r.endsAt <= o.now ? 1 : 0;
      else if (r.status !== 'PENDING') left++;
      continue;
    }
    if (r.status === 'CANCELLED') out.cancelled++;
    if (r.status === 'CONFIRMED' && r.endsAt <= o.now) out.unmarked++;
    const missed = r.status === 'NO_SHOW';
    if (!missed && r.status !== 'SEATED') continue;
    if (missed) { out.noShow++; out.lostGuests += r.partySize; } else { out.came++; out.guests += r.partySize; }
    const start = localClock(r.startsAt, o.timeZone), day = dayOf(start);
    const lead = Math.round((Date.parse(day) - Date.parse(dayOf(localClock(r.createdAt, o.timeZone)))) / 86_400_000);
    for (const [kind, key] of [
      ['LEAD', lead < 1 ? 'SAME' : lead < 3 ? 'NEAR' : lead < 7 ? 'WEEK' : 'LONG'],
      ['SOURCE', r.online ? 'ONLINE' : 'STAFF'],
      ['PARTY', r.partySize < 3 ? '1-2' : r.partySize < 5 ? '3-4' : r.partySize < 8 ? '5-7' : '8+'],
      ['DAY', weekday(day)],
      ['HOUR', String(Math.floor(start.minute / 60))],
    ] as [GroupKind, string][]) {
      const g = groups.get(kind + key) ?? { kind, key, total: 0, noShow: 0 };
      g.total++;
      if (missed) g.noShow++;
      groups.set(kind + key, g);
    }
  }
  const all = out.came + out.noShow, usual = out.noShow / Math.max(1, all);
  const measured = out.unmarked <= all * UNMARKED;
  const rate = (g: ResultGroup) => g.noShow / g.total;
  const tried = [...groups.values()].filter((g) => g.total >= MIN_GROUP && g.total < all);
  const worst = (measured ? tried : []).filter((g) => g.noShow >= MIN_MISSED && rate(g) >= usual * OFTEN && !byChance({ all, hits: out.noShow, picked: g.total, got: g.noShow }, tried.length))
    .sort((a, b) => rate(b) - rate(a) || b.noShow - a.noShow).slice(0, WORST);
  return { ...out, measured, worst, queue: waits.length + left + waiting ? { seated: waits.length, left, unmarked: waiting, minutes: middle(waits) } : null };
}

/** Şubenin son 90 günü ve önümüzdeki hafta gelecek, daha önce gelmemiş misafirler. `money`: satışları görme izni. */
export async function reservationResults(tx: Tx, s: BranchScope, money: boolean, now = new Date()) {
  const today = businessDayOf(now, s.timezone, s.dayShift), first = addDays(today, 1 - RESULT_DAYS);
  const { from } = dayRange(first, s.timezone, s.dayShift);
  const rows = await tx.posReservation.findMany({
    where: { branchId: s.branchId, startsAt: { gte: from, lte: now } },
    select: { status: true, partySize: true, startsAt: true, endsAt: true, createdAt: true, seatedAt: true, online: true, queued: true, ticketId: true },
  });
  const tickets = await liveTickets(tx, s.accountId, rows.flatMap((r) => (r.status === 'SEATED' && r.ticketId ? [r.ticketId] : [])));
  const live = (r: { ticketId: string | null }) => (r.ticketId ? tickets.get(r.ticketId) : undefined);
  const sum = summarize(rows.map((r) => ({ ...r, undone: r.status === 'SEATED' && live(r)?.status === 'CANCELLED' })), { now, timeZone: s.timezone, dayShift: s.dayShift });

  let spend: { amount: number; guests: number; otherAmount: number; otherGuests: number } | null = null;
  if (money) {
    // Kişi başı tutar yalnız kişi sayısı bilinen masalarla; iki rezervasyon aynı adisyondaysa bir kez sayılır.
    const mine = [...new Set(rows.flatMap((r) => (r.status === 'SEATED' && !r.queued && live(r)?.status === 'PAID' ? [live(r)!.id] : [])))];
    const [row] = await tx.$queryRaw<{ amount: number; guests: number; otherAmount: number; otherGuests: number }[]>(Prisma.sql`
      WITH mine AS (SELECT w.id FROM ${idList(mine)}), other AS (
        SELECT t.total - t.refunded_total AS net, t.guest_count FROM pos_tickets t
        WHERE t.account_id = ${s.accountId}::uuid AND t.branch_id = ${s.branchId}::uuid AND t.status = 'PAID' AND t.table_id IS NOT NULL AND t.guest_count > 0
          AND t.opened_at >= ${from} AND t.opened_at <= ${now} AND NOT EXISTS (SELECT 1 FROM mine m WHERE m.id = t.id))
      SELECT COALESCE(sum(t.total - t.refunded_total), 0)::float8 AS amount, COALESCE(sum(t.guest_count), 0)::int AS guests,
        (SELECT COALESCE(sum(net), 0) FROM other)::float8 AS "otherAmount", (SELECT COALESCE(sum(guest_count), 0) FROM other)::int AS "otherGuests"
      FROM mine m JOIN pos_tickets t ON t.id = m.id WHERE t.guest_count > 0`);
    spend = row;
  }

  const coming = await tx.posReservation.findMany({
    where: { branchId: s.branchId, status: { in: ['PENDING', 'CONFIRMED'] }, customerId: { not: null }, startsAt: { gt: now, lt: dayRange(addDays(today, AHEAD_DAYS), s.timezone, s.dayShift).to } },
    include: { customer: true }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 1000,
  });
  const stats = await guestStats(tx, s.accountId, [...new Set(coming.map((r) => r.customerId!))]);
  const calls = coming.filter((r) => (stats.get(r.customerId!)?.noShows ?? 0) > 0);
  return {
    days: RESULT_DAYS, from: first, to: today, ...sum, spend,
    calls: calls.slice(0, CALL_LIMIT).map((r) => ({ id: r.id, name: r.name, partySize: r.partySize, startsAt: r.startsAt, guestId: r.customerId!, phone: guestPhone(s, r.customer!), noShows: stats.get(r.customerId!)!.noShows, visits: stats.get(r.customerId!)!.visits })),
    callCount: calls.length,
  };
}
