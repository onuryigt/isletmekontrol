import { byChance } from '../../common/chance';
import { addDays, localClock, recordedClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { openConnectionSecret } from '../../pos-hub/secret';
import { phoneRefHash } from '../../sales/customer-ref';
import { connectionId } from './drivers';
import type { BranchScope } from './settings';

const MIN = 60_000, DAY = 86_400_000;
const DAYS = 30, KEEP_DAYS = 90;
/** Bu sürede yeniden arayan aynı iş için arıyordur. */
const SAME = 30 * MIN;
/** Bu kadar önce siparişi olan, siparişini sormak için arıyordur. */
const RECENT = 180 * MIN;
const MIN_GROUP = 10, MIN_LOST = 5, OFTEN = 1.5, WORST = 3;

interface Call { id: string; phone: string; at: Date }
export type Outcome = 'ORDERED' | 'EXISTING' | 'LOST';
export interface Attempt { id: string; at: Date; outcome: Outcome; known: boolean }

/**
 * Üstünden 24 saat geçen aramaların sonucu: sipariş geldi mi. Cihaz yalnız telefonun çaldığını bilir, açıldığını bilmez;
 * bu yüzden açılma üstüne sonuç yazılmaz. Art arda aramalar bir kez sayılır: ilkiyle birlikte ötekiler de kapanır (`done`).
 */
export function settleCalls(calls: Call[], orders: { phone: string; at: Date }[], now: Date): { attempts: Attempt[]; done: string[] } {
  const ordersOf = new Map<string, number[]>();
  for (const x of orders) ordersOf.set(x.phone, [...ordersOf.get(x.phone) ?? [], +x.at]);
  const byPhone = new Map<string, Call[]>();
  for (const c of [...calls].sort((a, b) => +a.at - +b.at)) { const list = byPhone.get(c.phone); if (list) list.push(c); else byPhone.set(c.phone, [c]); }
  const attempts: Attempt[] = [], done: string[] = [];
  for (const [phone, list] of byPhone) {
    const times = ordersOf.get(phone) ?? [];
    for (let i = 0; i < list.length && +list[i].at < +now - DAY;) {
      const first = +list[i].at;
      let j = i;
      while (j < list.length && +list[j].at <= first + SAME) j++;
      const within = (from: number, to: number) => times.some((at) => at >= from && at <= to);
      attempts.push({ id: list[i].id, at: list[i].at, outcome: within(first, first + DAY) ? 'ORDERED' : within(first - RECENT, first) ? 'EXISTING' : 'LOST', known: times.some((at) => at < first) });
      done.push(...list.slice(i, j).map((c) => c.id));
      i = j;
    }
  }
  return { attempts, done };
}

/** Numaralı arama kaydını 24 saat sonra siler, geriye numarasız sonucunu bırakır. Sonuç çıkarılamasa da kayıt silinir. */
export async function retireCalls(tx: Tx, accountId: string, now: Date) {
  await tx.posPhoneAttempt.deleteMany({ where: { accountId, at: { lt: new Date(+now - KEEP_DAYS * DAY) } } });
  const old = new Date(+now - DAY);
  const rows = await tx.posServiceCall.findMany({ where: { accountId, phoneCipher: { not: null }, createdAt: { lt: new Date(+old + SAME) } }, select: { id: true, branchId: true, phoneCipher: true, createdAt: true } });
  if (!rows.some((c) => c.createdAt < old)) return;
  const done: string[] = [];
  for (const branchId of new Set(rows.map((c) => c.branchId))) {
    const calls = rows.filter((c) => c.branchId === branchId).flatMap((c) => {
      try { return [{ id: c.id, phone: phoneRefHash(openConnectionSecret<string>(connectionId({ accountId, branchId }, c.id), c.phoneCipher!)), at: c.createdAt }]; } catch { return []; }
    });
    const phones = [...new Set(calls.map((c) => c.phone))];
    const people = await tx.posCustomer.findMany({ where: { accountId, branchId, phoneHash: { in: phones } }, select: { id: true, phoneHash: true } });
    const hashOf = new Map(people.map((p) => [p.id, p.phoneHash]));
    const placed = people.length ? await tx.posDelivery.findMany({ where: { accountId, branchId, customerId: { in: people.map((p) => p.id) } }, select: { customerId: true, createdAt: true } }) : [];
    // Müşteri kartı seçilmeden telefonuyla açılan adisyon da aynı numaranın siparişidir.
    const tickets = await tx.posTicket.findMany({ where: { accountId, branchId, customerRef: { in: phones.map((p) => 'p:' + p) } }, select: { customerRef: true, openedAt: true } });
    const settled = settleCalls(calls, [...placed.map((d) => ({ phone: hashOf.get(d.customerId!)!, at: d.createdAt })), ...tickets.map((t) => ({ phone: t.customerRef!.slice(2), at: t.openedAt }))], now);
    await tx.posPhoneAttempt.createMany({ data: settled.attempts.map((a) => ({ ...a, accountId, branchId })), skipDuplicates: true });
    done.push(...settled.done);
  }
  await tx.posServiceCall.deleteMany({ where: { accountId, phoneCipher: { not: null }, OR: [{ createdAt: { lt: old } }, { id: { in: done } }] } });
}

/** Saf hesap. `worst`: siparişe dönmeyeni genel orandan belirgin çok olan saat ve günler; rastlantıyla çıkabilecek olan yazılmaz. */
export function summarizeCalls(attempts: Attempt[], timeZone: string, dayShift = 0) {
  const rows = attempts.filter((a) => a.outcome !== 'EXISTING'), lost = rows.filter((a) => a.outcome === 'LOST');
  const groups = new Map<string, { kind: 'HOUR' | 'DAY'; key: string; total: number; lost: number }>();
  for (const a of rows) {
    const day = recordedClock(a.at, timeZone, dayShift).day;
    for (const [kind, key] of [['HOUR', String(Math.floor(localClock(a.at, timeZone).minute / 60))], ['DAY', String(new Date(day).getUTCDay() || 7)]] as const) {
      const g = groups.get(kind + key) ?? { kind, key, total: 0, lost: 0 };
      groups.set(kind + key, g);
      g.total++;
      if (a.outcome === 'LOST') g.lost++;
    }
  }
  const tried = [...groups.values()].filter((g) => g.total >= MIN_GROUP && g.total < rows.length);
  const usual = lost.length / Math.max(1, rows.length);
  const worst = tried.filter((g) => g.lost >= MIN_LOST && g.lost / g.total >= usual * OFTEN && !byChance({ all: rows.length, hits: lost.length, picked: g.total, got: g.lost }, tried.length))
    .sort((a, b) => b.lost / b.total - a.lost / a.total || b.lost - a.lost).slice(0, WORST);
  return { calls: rows.length, existing: attempts.length - rows.length, lost: lost.length, lostKnown: lost.filter((a) => a.known).length, worst };
}

/** Son 30 günde gelen telefonların sonucu. Son 24 saat henüz sonuçlanmadığı için girmez. */
export async function missedCallReport(tx: Tx, s: BranchScope, now = new Date()) {
  const shift = s.dayShift ?? 0, dayOf = (at: Date) => recordedClock(at, s.timezone, shift).day;
  const rows = await tx.posPhoneAttempt.findMany({ where: { accountId: s.accountId, branchId: s.branchId, at: { gte: new Date(+now - DAYS * DAY) } }, select: { id: true, at: true, outcome: true, known: true }, orderBy: { at: 'asc' } });
  return { days: DAYS, from: rows.length ? dayOf(rows[0].at) : addDays(dayOf(now), -DAYS), ...summarizeCalls(rows as Attempt[], s.timezone, shift) };
}
