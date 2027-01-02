import { randomUUID } from 'node:crypto';
import type { PosDrawerSession, Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import type { CarriedCollections } from '../../finance/carried-collections';
import { denominationTotal } from '../../finance/finance';
import { paymentLines } from '../../finance/finance-common';
import type { StaffCtx } from '../pos-auth.service';
import { ensurePosSource } from '../sales-bridge';
import { sumForeign } from '../foreign-cash';
import { conflict, declaration, expected, money, sum } from './rules';
import { FiscalZ, zNumber } from './fiscal';
import { freeLines } from './closing-lines';
import type { MoneyRows } from './sessions';
import type { report } from './report';
import type { Earlier } from './day-parts';
import { tmsg } from '../../i18n/msg';

export const json = (data: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(data));
/** Kasa kalemine girmeyen ödeme türleri. */
const POINT_KINDS = ['UNPAID', 'STAFF_POINTS', 'LOYALTY'];
type Stats = Awaited<ReturnType<typeof report>>['stats'];

export type SessionCount = Omit<ReturnType<typeof declaration>, 'note'> & { note?: string | null };
/** Gün sonunda finans kapanışına yazılacak tutarlar. Tek sayımda o sayımın kendisidir. */
export interface DayTotals {
  opening: number;
  carryOver: number;
  system: ReturnType<typeof expected>;
  count: SessionCount;
  /** Kasaya girmediği için sayılmayan mobil; beyanı sistem tutarına eşittir, `count` içinde vardır. */
  noTillMobile: number;
}

/**
 * Günün küpür dökümü. Birden çok sayımda yalnız dökümler sayılan nakdi kuruşu kuruşuna verirse toplanır: bırakılıp
 * yeniden sayılan para, tek tutarla girilen sayım ya da döviz varsa döküm nakitle tutmaz ve boş kalır.
 */
function dayDenominations(counts: SessionCount[], cash: number): SessionCount['denominations'] {
  if (counts.length === 1) return counts[0].denominations;
  const pieces = new Map<number, number>();
  for (const d of counts.flatMap(c => c.denominations ?? [])) pieces.set(d.value, (pieces.get(d.value) ?? 0) + d.count);
  const list = [...pieces].map(([value, count]) => ({ value, count })).sort((a, b) => b.value - a.value);
  return denominationTotal(list) === cash ? list : [];
}

/**
 * Birden çok sayımın gün toplamı. Bir sayımda bırakılıp aynı kasanın sonraki açılışında yeniden
 * sayılan para iki kez toplanmaz; bırakılan toplam, her kasanın son sayımında kalandır. `outside` kasaya girmeyen paradır; `loan` kasası
 * bilinmeyen gider, günün nakit farkında görünür.
 */
export function dayTotals(sessions: { drawerId: string; opening: number; carryOver: number; system: DayTotals['system']; count: SessionCount }[],
  outside: DayTotals['system'], loan: number): DayTotals {
  const total = (of: (s: typeof sessions[number]) => number) => sum(sessions, of);
  const openings = total(s => s.opening);
  const isLast = (s: typeof sessions[number]) => !sessions.slice(sessions.indexOf(s) + 1).some(x => x.drawerId === s.drawerId);
  // Finans kapanışında avans eksiye düşemez: bırakılan para açılışa hiç yazılmadıysa kalanı düşülmez.
  const inner = Math.min(total(s => isLast(s) ? 0 : s.carryOver), openings);
  const system = { cash: money(total(s => s.system.cash) - inner - loan), card: money(total(s => s.system.card) + outside.card), mobile: money(total(s => s.system.mobile) + outside.mobile),
    cashPayout: total(s => s.system.cashPayout), expenses: money(total(s => s.system.expenses) + loan), flow: total(s => s.system.flow),
    collections: money(total(s => s.system.collections) + outside.collections), courier: total(s => s.system.courier), refund: money(total(s => s.system.refund) + outside.refund) };
  const banks = new Map<string, { name: string; amount: number }>();
  for (const b of sessions.flatMap(s => s.count.banks)) {
    const key = b.name.toLocaleLowerCase('tr');
    banks.set(key, { name: banks.get(key)?.name ?? b.name, amount: money((banks.get(key)?.amount ?? 0) + b.amount) });
  }
  const cash = money(total(s => s.count.cash) - inner), card = money(total(s => s.count.card) + outside.card), mobile = money(total(s => s.count.mobile) + outside.mobile);
  const diff = { cash: money(cash - system.cash), card: money(card - system.card), mobile: money(mobile - system.mobile) };
  const foreign = sumForeign(sessions.map(s => s.count.foreign));
  const notes = [...new Set(sessions.flatMap(s => s.count.note ? [s.count.note] : []))];
  return { opening: money(openings - inner), carryOver: total(s => isLast(s) ? s.carryOver : 0), system, noTillMobile: outside.mobile,
    count: { cash, banks: [...banks.values()], card, mobile, denominations: dayDenominations(sessions.map(s => s.count), cash), diff,
      note: notes.join(' · ') || undefined, totalDiff: money(diff.cash + diff.card + diff.mobile), ...(foreign.length ? { foreign } : {}) } };
}

interface Saving {
  businessDate: Date;
  /** Günün sayılmış açılışları; tek sayımlı günde açık olan tek açılış. */
  sessions: PosDrawerSession[];
  stats: Pick<Stats, 'receiptTotal' | 'receipts' | 'from' | 'to' | 'currencies' | 'currencyTotals' | 'paymentBreakdown'>;
  money: MoneyRows;
  totals: DayTotals;
  fiscalZ: FiscalZ;
  /** Tek sayımlı günün açılışı bu kayıtla birlikte kapanır. */
  closes: boolean;
  /** Tek sayımlı günün açılışına yazılır: gününü aşan kasanın aralığı kapandığı anda biter. */
  coversUntil: Date | null;
  /** Hiçbir kasada sayılmayan satırlar; kasa ayrıca sayıldıysa dolu, tek adımlı gün sonunda boş. `money` içinde de vardır. */
  uncounted: MoneyRows;
  carried: CarriedCollections | null;
  /** Günün kasa ayrıntısı: gün satırına, kasa ayrıca sayıldıysa finans kapanışına da yazılır. */
  detail: object;
  /** Aynı günün daha önce alınmış gün sonları. */
  earlier: Earlier;
}

/** Gün sonu: Z kaydı, finans kapanışı ve kapanan günün satırı birlikte yazılır. */
export async function saveClosing(tx: Tx, ctx: StaffCtx, { businessDate, sessions, stats, money: rows, totals, fiscalZ, closes, coversUntil, uncounted, carried, detail, earlier }: Saving, now: Date) {
  const { accountId, businessId, branchId, membershipId, staffName } = ctx;
  const { system, count } = totals;
  const scope = { accountId, businessId, branchId, businessDate };
  const existing = await tx.cashClosing.findFirst({ where: scope });
  // Yeniden açılan günün kapanışı bütün sayımlardan yeniden kurulur; panelden girilen kapanışa dokunulmaz.
  const renewed = existing?.status === 'REOPENED' && earlier.part > 1 && (existing.systemSnapshot as { pos?: boolean } | null)?.pos ? existing : null;
  if (existing && !renewed) conflict('CLOSING_EXISTS', tmsg('Panelde aynı gün için kapanış var. Yetkili kişi önce bu kaydı incelemeli.'));
  const sourceId = await ensurePosSource(tx, accountId, businessId, branchId);
  const salesTotal = (kind: string) => money(sum(rows.payments, t => t.kind === kind ? t.amount : 0)
    - sum(rows.refunds, r => r.kind === kind && r.status === 'SUCCESS' ? r.amount : 0));
  const zNo = zNumber(fiscalZ);
  const z = await tx.posDayClose.create({ data: { ...scope, sourceId, part: earlier.part, zNo, fiscalZ: json(fiscalZ), origin: 'PUSH', total: money(stats.receiptTotal - earlier.total), receiptCount: Math.max(0, stats.receipts - earlier.receipts),
    cashTotal: money(salesTotal('CASH') - earlier.cash), cardTotal: money(salesTotal('CARD') - earlier.card), enteredById: membershipId, enteredByName: staffName,
    note: 'Satış ekranı · ' + (count.note ?? 'Gün sonu') } });

  // Finans formunda nakit beyanı sayım − avans + gider olarak hesaplanır.
  // Avans dışı hareketleri ve satış dışı tahsilatı cirodan ayrı tut.
  const lines = await paymentLines(tx, accountId, businessId);
  const actual = new Map<string, number>();
  const declared = new Map<string, number>();
  // Kasada kimsenin saymadığı ödemeler: beyanları sistem tutarıyla doldurulur, kalemde ayrıca işaretlenir.
  const filled = new Map<string, number>();
  const free = await freeLines(tx, accountId, businessId, lines, [...rows.payments, ...rows.refunds]);
  const line = (kind: string, name = '') => free(kind, name) ?? lines.find(l => l.kind === kind && l.labelMatch.some(v => v.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr')))
    ?? lines.find(l => l.kind === kind && !l.labelMatch.length) ?? lines.find(l => l.kind === kind);
  const add = (map: Map<string, number>, kind: string, amount: number, name?: string) => {
    const l = line(kind, name);
    if (!l && amount) conflict('CLOSING_LINE_REQUIRED', tmsg('Finans ayarlarından eksik ödeme kalemini ekleyin.'));
    if (l) map.set(l.id, money((map.get(l.id) ?? 0) + amount));
  };
  for (const t of rows.payments) {
    if (POINT_KINDS.includes(t.kind)) continue;
    const kind = t.kind === 'MOBILE' ? 'ONLINE' : t.kind;
    const counted = ['CASH','CARD','MOBILE'].includes(t.kind);
    add(actual, kind, t.amount, counted ? t.bankName ?? t.name : t.name);
    if (!counted) for (const map of [declared, filled]) add(map, kind, t.amount, t.name);
  }
  // Puan olarak dönen iade, puanla ödeme gibi kasa kalemlerine girmez.
  const refunds = rows.refunds.filter(r => r.status === 'SUCCESS' && !POINT_KINDS.includes(r.kind));
  // Ödeme bankasının kalemine yazıldıysa iadesi de o bankadan düşer; iade kaydında banka adı yoktur.
  const carded = refunds.flatMap(r => ['CARD','MOBILE'].includes(r.kind) && r.paymentId ? [r.paymentId] : []);
  const banks = new Map((carded.length ? await tx.posTicketPayment.findMany({ where: { id: { in: carded }, ticket: { branchId } },
    select: { id: true, bankName: true } }) : []).map(p => [p.id, p.bankName]));
  for (const r of refunds) {
    const kind = r.kind === 'MOBILE' ? 'ONLINE' : r.kind;
    // İade, ödemesinin yazıldığı kalemden düşer.
    add(actual, kind, -r.amount, banks.get(r.paymentId ?? '') ?? r.name);
    if (!['CASH','CARD','MOBILE'].includes(r.kind)) for (const map of [declared, filled]) add(map, kind, -r.amount, r.name);
  }
  // Hiçbir kasaya girmeyen kart ve mobil de sayılmaz; beyanı kendi kaleminde sistem tutarıdır.
  const outside = [...uncounted.payments.map(t => ({ kind: t.kind, amount: t.amount, name: t.bankName ?? t.name })),
    ...uncounted.refunds.filter(r => r.status === 'SUCCESS').map(r => ({ kind: r.kind, amount: -r.amount, name: banks.get(r.paymentId ?? '') ?? r.name }))];
  for (const t of outside.filter(x => ['CARD','MOBILE'].includes(x.kind))) {
    for (const map of [declared, filled]) add(map, t.kind === 'MOBILE' ? 'ONLINE' : t.kind, t.amount, t.name);
  }
  for (const b of count.banks) add(declared, 'CARD', b.amount, b.name);
  // Bahşiş ve cari tahsilat satışın kalemine girmez. Sayılmayan kart ve mobil yukarıda yazıldı.
  const extras = (from: MoneyRows, kind: string) => sum(from.collections, c => c.method === kind ? c.amount : 0) + sum(from.payments, t => t.kind === kind ? t.tip : 0);
  const adjust = (kind: string) => extras(rows, kind) - extras(uncounted, kind);
  add(declared, 'CARD', -adjust('CARD'));
  add(declared, 'ONLINE', count.mobile - totals.noTillMobile - adjust('MOBILE'));
  const cashAdjustment = system.flow - system.cashPayout + sum(rows.collections, c => c.method === 'CASH' ? c.amount : 0);
  const undeclared = Object.fromEntries([...filled].filter(([, amount]) => amount).map(([id, amount]) => [id, { amount, declared: declared.get(id) ?? 0 }]));
  const snapshot = { source: 'TILL', total: stats.receiptTotal, receipts: stats.receipts, pos: true, byLine: Object.fromEntries(actual), undeclared,
    cashAdjustment, dayCloseId: z.id, zNo, fiscalZ, system, ...count,
    ...(carried ? { carriedCollections: carried } : {}) };
  const closed = { status: 'SUBMITTED' as const, openingFloat: totals.opening,
    countedCash: count.cash, // Küpür toplamı dövizi içermez; finans formu toplamı küpürden yeniden kurmasın.
    denominations: json(count.foreign?.some(f => f.counted) ? [] : count.denominations), carryOver: totals.carryOver, cashExpenses: system.expenses,
    note: count.note ?? null, submittedAt: now, submittedById: membershipId,
    submittedByName: staffName, systemSnapshot: json(closes ? snapshot : { ...snapshot, ...detail }) };
  const closing = renewed ? await tx.cashClosing.update({ where: { id: renewed.id }, data: { ...closed, reopenedAt: null, reopenedByName: null, reopenReason: null, staleOverrideReason: null, countSessionId: null } })
    : await tx.cashClosing.create({ data: { ...scope, ...closed, createdById: membershipId, createdByName: staffName } });
  if (renewed) await tx.cashClosingLine.deleteMany({ where: { accountId, closingId: closing.id } });
  await tx.cashClosingLine.createMany({ data: lines.map(l => ({ accountId, closingId: closing.id, lineId: l.id, kind: l.kind,
    name: l.name, labelMatch: l.labelMatch, sortOrder: l.sortOrder, declaredAmount: declared.get(l.id) ?? 0 })) });
  if (closes) {
    const [only] = sessions;
    await tx.posDrawerSession.update({ where: { id: only.id }, data: { closedAt: now, coversUntil, closedBy: staffName,
      counted: count.cash, carryOver: totals.carryOver, snapshot: json({ ...snapshot, paymentBreakdown: stats.paymentBreakdown }) } });
  } else {
    // Önceki bölümün sayımları kendi Z'sinde kalır.
    for (const s of sessions.filter(s => !(s.snapshot as { dayCloseId?: string } | null)?.dayCloseId)) await tx.posDrawerSession.update({ where: { id: s.id },
      data: { snapshot: json({ ...(s.snapshot as object | null), dayCloseId: z.id, zNo, fiscalZ }) } });
  }
  await tx.posDrawerDay.create({ data: { id: randomUUID(), accountId, branchId, businessDate, part: earlier.part, closedAt: now, closedBy: staffName, closedById: membershipId,
    dayCloseId: z.id, cashClosingId: closing.id, snapshot: json({ from: stats.from, to: stats.to, receiptTotal: stats.receiptTotal, receipts: stats.receipts,
      currencies: stats.currencies, currencyTotals: stats.currencyTotals, ...detail }) } });
  return { z, zNo, fiscalZ, closingId: closing.id };
}
