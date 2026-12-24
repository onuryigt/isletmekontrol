/**
 * Cari tahsilatın adisyonlarla eşleşmesi (docs/pos-5.md "Cari tahsilatın
 * adisyonlarla eşleşmesi"). Bakiye yalnız hareketlerin toplamıdır; eşleşme
 * hangi paranın hangi adisyonu kapattığını yazar, hiçbir hareketin tutarını
 * değiştirmez.
 *
 * Her an tutan eşitlik: bakiye = −Σ kalan borç + eşleşmemiş alacak + avans.
 *
 * Bu özellikten önceki tahsilatın hangi adisyonu kapattığı bilinmez ve
 * uydurulmaz: `matching` boş kalır, serbest tutarı "eşleşmemiş" görünür.
 * Yalnız gösterimde ve sıralamada en eski borçları karşıladığı varsayılır
 * (`covered`), böylece aynı borç ikinci kez istenmez.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

export interface MatchEntry {
  id: string;
  kind: string;
  amount: number;
  ticketId: string | null;
  ticketNumber: number | null;
  paymentId: string | null;
  createdAt: Date;
  /** Dağıtım kararı yazılmamış eski tahsilat. */
  legacy: boolean;
  reversesId: string | null;
}
export interface MatchLink { creditEntryId: string; chargeEntryId: string; amount: number }

/** Bir harcama hareketi: iadeleri düşülmüş borç, ödenen ve kalan. */
export interface Debt { entryId: string; group: string; ticketId: string | null; ticketNumber: number | null; createdAt: Date; owed: number; paid: number; remaining: number; covered: number }
export interface Credit { entryId: string; createdAt: Date; amount: number; used: number; free: number; legacy: boolean }

const byTime = (a: { createdAt: Date; entryId: string }, b: { createdAt: Date; entryId: string }) => +a.createdAt - +b.createdAt || (a.entryId < b.entryId ? -1 : 1);
const sum = <T>(rows: T[], of: (r: T) => number) => rows.reduce((a, r) => a + of(r), 0);

/** Geri alınmamış hareketlerden borçlar ve alacaklar; ikisi de eskiden yeniye. */
export function matchBook(entries: MatchEntry[], links: MatchLink[]) {
  const undone = new Set(entries.flatMap((e) => (e.reversesId ? [e.id, e.reversesId] : [])));
  const live = entries.filter((e) => !undone.has(e.id));
  const charged = new Set(live.filter((e) => e.kind === 'CHARGE' && e.paymentId).map((e) => e.paymentId));
  const isBack = (e: MatchEntry) => e.kind === 'ADJUST' && !!e.paymentId && charged.has(e.paymentId);
  const total = (m: Map<string, number>, key: string, amount: number) => m.set(key, (m.get(key) ?? 0) + amount);
  const back = new Map<string, number>(), paidOf = new Map<string, number>(), usedOf = new Map<string, number>();
  for (const e of live) if (isBack(e)) total(back, e.paymentId!, e.amount);
  for (const l of links) {
    total(paidOf, l.chargeEntryId, l.amount);
    total(usedOf, l.creditEntryId, l.amount);
  }
  const debts: Debt[] = live.filter((e) => e.amount < 0).map((e) => {
    const owed = -e.amount - (e.kind === 'CHARGE' && e.paymentId ? back.get(e.paymentId) ?? 0 : 0);
    const paid = paidOf.get(e.id) ?? 0;
    return { entryId: e.id, group: e.ticketId ?? e.id, ticketId: e.ticketId, ticketNumber: e.ticketNumber, createdAt: e.createdAt, owed, paid, remaining: owed - paid, covered: 0 };
  }).sort(byTime);
  const credits: Credit[] = live.filter((e) => e.amount > 0 && !isBack(e)).map((e) => {
    const used = usedOf.get(e.id) ?? 0;
    return { entryId: e.id, createdAt: e.createdAt, amount: e.amount, used, free: e.amount - used, legacy: e.legacy };
  }).sort(byTime);
  let unmatched = sum(credits, (c) => (c.legacy ? c.free : 0));
  const totals = { remaining: sum(debts, (d) => d.remaining), unmatched, advance: sum(credits, (c) => (c.legacy ? 0 : c.free)) };
  for (const d of debts) {
    d.covered = Math.min(d.remaining, unmatched);
    unmatched -= d.covered;
  }
  return { debts, credits, totals };
}
export type MatchBook = ReturnType<typeof matchBook>;

/** Vadesi geçmiş hesabı: gerçek eşleşme düşülür, serbest alacağın tamamı en eski borçtan başlar. */
export function openDebts({ debts, totals }: MatchBook): { amount: number; createdAt: Date }[] {
  let free = totals.unmatched + totals.advance;
  return debts.map((d) => {
    const used = Math.min(d.remaining, free);
    free -= used;
    return { amount: used - d.remaining, createdAt: d.createdAt };
  }).filter((d) => d.amount < 0);
}

export interface Pick { id: string; amount?: number; remaining?: number }

/** Carilerin geri alınmamış hareketleri ve eşleşmeleri. Dağıtım kararının gövdesi taşınmaz: cari listesi binlerce hareketi birlikte okur. */
export async function loadRows(tx: Tx, partyIds: string[]) {
  const party = Prisma.sql`party_id = ANY(${partyIds}::uuid[])`;
  const entries = await tx.$queryRaw<(MatchEntry & { partyId: string })[]>(Prisma.sql`
    SELECT party_id AS "partyId", id, kind, amount, ticket_id AS "ticketId", ticket_number AS "ticketNumber", payment_id AS "paymentId",
      created_at AS "createdAt", matching IS NULL AS legacy, reverses_id AS "reversesId"
    FROM pos_account_entries WHERE ${party} AND reversed_at IS NULL`);
  const links = await tx.$queryRaw<(MatchLink & { partyId: string })[]>(Prisma.sql`
    SELECT party_id AS "partyId", credit_entry_id AS "creditEntryId", charge_entry_id AS "chargeEntryId", amount
    FROM pos_account_allocations WHERE ${party} AND released_at IS NULL`);
  return { entries, links };
}

export async function loadBook(tx: Tx, partyId: string): Promise<MatchBook> {
  const { entries, links } = await loadRows(tx, [partyId]);
  return matchBook(entries, links);
}

interface Owner { accountId: string; businessId: string; partyId: string; byName: string }

/** Alacakları borçlara sırayla yazar; `want` borç başına en çok tutardır. Cari satırı kilitliyken çağrılır. */
export async function link(tx: Tx, o: Owner, credits: Credit[], debts: Debt[], want: Map<string, number>) {
  const now = new Date();
  const data: Prisma.PosAccountAllocationCreateManyInput[] = [];
  // Biten alacağa dönülmez: yıllardır işleyen caride binlerce borç ile alacak çarpıştırılmaz.
  const free = credits.filter((c) => c.free > 0);
  let at = 0;
  for (const d of debts) {
    let need = Math.min(d.remaining, want.get(d.entryId) ?? 0);
    while (need > 0 && at < free.length) {
      const c = free[at];
      const amount = Math.min(need, c.free);
      data.push({ id: randomUUID(), ...o, creditEntryId: c.entryId, chargeEntryId: d.entryId, amount, createdAt: now });
      c.free -= amount; c.used += amount;
      d.paid += amount; d.remaining -= amount;
      need -= amount;
      if (c.free <= 0) at++;
    }
  }
  if (data.length) await tx.posAccountAllocation.createMany({ data });
  return data;
}

/**
 * Seçim yoksa: avanslar ve yeni tahsilat en eski borçtan başlar. Eşleşmemiş eski
 * tahsilatın karşıladığı pay atlanır; hangi borcu kapattığı yine yazılmaz.
 */
export async function matchOldest(tx: Tx, o: Owner, book: MatchBook) {
  return link(tx, o, book.credits.filter((c) => !c.legacy), book.debts, new Map(book.debts.map((d) => [d.entryId, d.remaining - d.covered])));
}

const taken = (code: string, message: string, extra: object) => new ConflictException({ statusCode: 409, code, message, ...extra });

/** Seçilen adisyonların borçları ve istenen tutarlar; ekranın gördüğü borç değiştiyse hiçbir şey yazılmaz. */
export function wanted(book: MatchBook, picks: Pick[]) {
  const debts: Debt[] = [];
  const want = new Map<string, number>();
  for (const p of picks) {
    const id = p.id.toLowerCase();
    const own = book.debts.filter((d) => d.group === id);
    const remaining = sum(own, (d) => d.remaining);
    const info = { ticketId: id, ticketNumber: own[0]?.ticketNumber ?? null, remaining };
    if (remaining <= 0) throw taken('ACCOUNT_TICKET_SETTLED', tmsg('Seçilen adisyonun borcu bu arada kapandı ya da geri alındı. Tahsilat kaydedilmedi. Listeyi yenileyip yeniden seçin.'), info);
    if ((p.remaining !== undefined && p.remaining !== remaining) || (p.amount ?? 0) > remaining) {
      throw taken('ACCOUNT_TICKET_CHANGED', tmsg('Seçilen adisyonun kalan borcu değişti. Tahsilat kaydedilmedi. Listeyi yenileyip yeniden seçin.'), info);
    }
    let left = p.amount ?? remaining;
    for (const d of own) {
      want.set(d.entryId, Math.min(left, d.remaining));
      left -= want.get(d.entryId)!;
      debts.push(d);
    }
  }
  return { debts, want };
}

export type TicketStatus = 'OPEN' | 'PARTIAL' | 'UNMATCHED' | 'PAID';
/** Adisyon başına borç satırları, eskiden yeniye. Aynı adisyonun birden çok cari ödemesi tek satırdır. */
export function ticketRows(book: MatchBook, termDays: number, now: Date) {
  const groups = new Map<string, Debt[]>();
  for (const d of book.debts) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
  return [...groups].map(([id, own]) => {
    const [first] = own;
    const amount = sum(own, (d) => d.owed), paid = sum(own, (d) => d.paid), remaining = sum(own, (d) => d.remaining), unmatched = sum(own, (d) => d.covered);
    const due = remaining - unmatched;
    const dueAt = new Date(+first.createdAt + termDays * 86_400_000);
    const status: TicketStatus = remaining <= 0 ? 'PAID' : due <= 0 ? 'UNMATCHED' : due < amount ? 'PARTIAL' : 'OPEN';
    return { id, ticketId: first.ticketId, ticketNumber: first.ticketNumber, at: first.createdAt, amount, paid, remaining,
      /** Eşleşmemiş eski tahsilatın karşıladığı pay ve bugün istenecek tutar. */
      unmatched, due, status, dueAt, overdueDays: due > 0 && dueAt < now ? Math.floor((+now - +dueAt) / 86_400_000) : 0, overdue: due > 0 && dueAt < now };
  });
}

/** Kapanmamış borcun vadeye göre dağılımı (gün). */
export function aging(rows: ReturnType<typeof ticketRows>) {
  const out = { notDue: 0, days30: 0, days60: 0, days90: 0, older: 0 };
  for (const r of rows) {
    if (r.due <= 0) continue;
    out[!r.overdue ? 'notDue' : r.overdueDays <= 30 ? 'days30' : r.overdueDays <= 60 ? 'days60' : r.overdueDays <= 90 ? 'days90' : 'older'] += r.due;
  }
  return out;
}

/** Borcu azalan harcamanın fazla eşleşmesi çözülür: en son yazılandan başlanır, çözülen para carinin avansı olur. */
export async function releaseOver(tx: Tx, chargeEntryId: string, owed: number, reason: string) {
  const rows = await tx.posAccountAllocation.findMany({ where: { chargeEntryId, releasedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  let over = sum(rows, (r) => r.amount) - owed;
  const now = new Date();
  for (const r of rows) {
    if (over <= 0) break;
    const back = Math.min(over, r.amount);
    over -= back;
    await tx.posAccountAllocation.update({ where: { id: r.id }, data: { releasedAt: now, releaseReason: reason.slice(0, 200) } });
    if (back < r.amount) {
      const { id: _, releasedAt: __, releaseReason: ___, ...kept } = r;
      await tx.posAccountAllocation.create({ data: { ...kept, id: randomUUID(), amount: r.amount - back } });
    }
  }
}

/** Geri alınan tahsilatın bütün eşleşmeleri çözülür; kapattığı adisyonlar yeniden açılır. */
export const releaseCredits = (tx: Tx, creditEntryIds: string[], reason: string) =>
  tx.posAccountAllocation.updateMany({ where: { creditEntryId: { in: creditEntryIds }, releasedAt: null }, data: { releasedAt: new Date(), releaseReason: reason.slice(0, 200) } });

export const lockParty = (tx: Tx, partyId: string) => tx.$queryRaw(Prisma.sql`SELECT id FROM ledger_parties WHERE id = ${partyId}::uuid FOR UPDATE`);

/**
 * Adisyonun cari ödemelerini geri alan işlem carileri baştan, kimlik sırasıyla kilitler.
 * Tahsilat önce cariyi, sonra kasa kilidini alır; ters sıra ikisini birbirine bekletir.
 */
export async function lockAccounts(tx: Tx, payments: { kind: string; partyId: string | null }[]) {
  const ids = [...new Set(payments.flatMap((p) => (p.kind === 'ACCOUNT' && p.partyId ? [p.partyId] : [])))].sort();
  for (const id of ids) await lockParty(tx, id);
}

/** Hareket satırının eşleşme özeti: tahsilatın kapattığı ya da harcamayı kapatan kayıtlar. */
export async function entryMatches(tx: Tx, partyId: string, book: MatchBook) {
  const links = await tx.posAccountAllocation.findMany({ where: { partyId, releasedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const ofCredit = new Map<string, typeof links>();
  for (const l of links) ofCredit.set(l.creditEntryId, [...(ofCredit.get(l.creditEntryId) ?? []), l]);
  const number = new Map(book.debts.map((d) => [d.entryId, { ticketId: d.ticketId, ticketNumber: d.ticketNumber }]));
  const out = new Map<string, object>();
  for (const c of book.credits) {
    out.set(c.entryId, { status: c.free <= 0 ? 'MATCHED' : c.legacy ? 'UNMATCHED' : 'ADVANCE', matched: c.used, free: c.free,
      tickets: (ofCredit.get(c.entryId) ?? []).map((l) => ({ ...number.get(l.chargeEntryId)!, amount: l.amount })) });
  }
  for (const d of book.debts) out.set(d.entryId, { status: d.remaining <= 0 ? 'PAID' : d.paid > 0 ? 'PARTIAL' : 'OPEN', paid: d.paid, remaining: d.remaining });
  return out;
}
