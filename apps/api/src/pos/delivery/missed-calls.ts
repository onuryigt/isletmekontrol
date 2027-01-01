import { byChance } from '../../common/chance';
import { addDays, localClock } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { openConnectionSecret } from '../../pos-hub/secret';
import { phoneRefHash } from '../../sales/customer-ref';
import { connectionId } from './drivers';
import type { BranchScope } from './settings';

const MIN = 60_000, DAY = 86_400_000;
const DAYS = 30, KEEP_DAYS = 90;
/** Arama kasada bu kadar sürede açılmadıysa kaçmıştır (canlı ekranla aynı süre). */
const LIVE = 5 * MIN;
/** Bu sürede yeniden arayan aynı iş için arıyordur; telefonu elden açıp girilen sipariş de bu sürede yazılır. */
const SAME = 30 * MIN;
const MIN_GROUP = 10, MIN_MISSED = 5, OFTEN = 1.5, WORST = 3;

interface Call { id: string; phone: string; at: Date; answeredAt: Date | null }
export type Outcome = 'ANSWERED' | 'ORDERED' | 'LOST';
export interface Attempt { id: string; at: Date; outcome: Outcome; known: boolean }

/**
 * Üstünden 24 saat geçen aramaların sonucu. Art arda aramalar bir kez sayılır: ilkiyle birlikte ötekiler de kapanır
 * (`done`). Cihaz telefonun elden açılıp açılmadığını bilmez; yarım saat içinde siparişi girilen arama açılmış sayılır.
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
      const group = list.slice(i, j), last = +group[group.length - 1].at;
      const ordered = (until: number) => times.some((at) => at >= first && at <= until);
      const answered = group.some((c) => c.answeredAt && +c.answeredAt - +c.at <= LIVE) || ordered(last + SAME);
      attempts.push({ id: group[0].id, at: group[0].at, outcome: answered ? 'ANSWERED' : ordered(first + DAY) ? 'ORDERED' : 'LOST', known: times.some((at) => at < first) });
      done.push(...group.map((c) => c.id));
      i = j;
    }
  }
  return { attempts, done };
}

/** Numaralı arama kaydını 24 saat sonra siler, geriye numarasız sonucunu bırakır. Sonuç çıkarılamasa da kayıt silinir. */
export async function retireCalls(tx: Tx, accountId: string, now: Date) {
  const old = new Date(+now - DAY);
  const rows = await tx.posServiceCall.findMany({ where: { accountId, phoneCipher: { not: null }, createdAt: { lt: new Date(+old + SAME) } }, select: { id: true, branchId: true, phoneCipher: true, createdAt: true, answeredAt: true } });
  if (!rows.some((c) => c.createdAt < old)) return;
  const done: string[] = [];
  for (const branchId of new Set(rows.map((c) => c.branchId))) {
    const calls = rows.filter((c) => c.branchId === branchId).flatMap((c) => {
      try { return [{ id: c.id, phone: phoneRefHash(openConnectionSecret<string>(connectionId({ accountId, branchId }, c.id), c.phoneCipher!)), at: c.createdAt, answeredAt: c.answeredAt }]; } catch { return []; }
    });
    const people = await tx.posCustomer.findMany({ where: { accountId, branchId, phoneHash: { in: [...new Set(calls.map((c) => c.phone))] } }, select: { id: true, phoneHash: true } });
    const hashOf = new Map(people.map((p) => [p.id, p.phoneHash]));
    const placed = people.length ? await tx.posDelivery.findMany({ where: { accountId, branchId, customerId: { in: people.map((p) => p.id) } }, select: { customerId: true, createdAt: true } }) : [];
    const settled = settleCalls(calls, placed.map((d) => ({ phone: hashOf.get(d.customerId!)!, at: d.createdAt })), now);
    await tx.posPhoneAttempt.createMany({ data: settled.attempts.map((a) => ({ ...a, accountId, branchId })), skipDuplicates: true });
    done.push(...settled.done);
  }
  await tx.posServiceCall.deleteMany({ where: { accountId, phoneCipher: { not: null }, OR: [{ createdAt: { lt: old } }, { id: { in: done } }] } });
  await tx.posPhoneAttempt.deleteMany({ where: { accountId, at: { lt: new Date(+now - KEEP_DAYS * DAY) } } });
}

/** Saf hesap. `worst`: genel orandan belirgin çok kaçan saat ve günler; rastlantıyla çıkabilecek olan yazılmaz. */
export function summarizeCalls(rows: Attempt[], timeZone: string) {
  const missed = rows.filter((a) => a.outcome !== 'ANSWERED'), lost = missed.filter((a) => a.outcome === 'LOST');
  const groups = new Map<string, { kind: 'HOUR' | 'DAY'; key: string; total: number; missed: number }>();
  for (const a of rows) {
    const c = localClock(a.at, timeZone);
    for (const [kind, key] of [['HOUR', String(Math.floor(c.minute / 60))], ['DAY', String(new Date(c.day).getUTCDay())]] as const) {
      const g = groups.get(kind + key) ?? { kind, key, total: 0, missed: 0 };
      groups.set(kind + key, g);
      g.total++;
      if (a.outcome !== 'ANSWERED') g.missed++;
    }
  }
  const tried = [...groups.values()].filter((g) => g.total >= MIN_GROUP && g.total < rows.length);
  const usual = missed.length / Math.max(1, rows.length);
  const worst = tried.filter((g) => g.missed >= MIN_MISSED && g.missed / g.total >= usual * OFTEN && !byChance({ all: rows.length, hits: missed.length, picked: g.total, got: g.missed }, tried.length))
    .sort((a, b) => b.missed / b.total - a.missed / a.total || b.missed - a.missed).slice(0, WORST);
  return { calls: rows.length, missed: missed.length, ordered: missed.length - lost.length, lost: lost.length, lostKnown: lost.filter((a) => a.known).length, worst };
}

/** Son 30 günde gelen telefonların sonucu. Son 24 saat henüz sonuçlanmadığı için girmez. */
export async function missedCallReport(tx: Tx, s: BranchScope, now = new Date()) {
  const today = localClock(now, s.timezone).day;
  const rows = await tx.posPhoneAttempt.findMany({ where: { accountId: s.accountId, branchId: s.branchId, at: { gte: new Date(+now - DAYS * DAY) } }, select: { id: true, at: true, outcome: true, known: true }, orderBy: { at: 'asc' } });
  return { days: DAYS, from: rows.length ? localClock(rows[0].at, s.timezone).day : addDays(today, -DAYS), ...summarizeCalls(rows as Attempt[], s.timezone) };
}
