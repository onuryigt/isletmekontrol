/**
 * POS-5: cari hesap (veresiye) ödemesi ve bakiye/limit hesapları.
 *
 * Bakiye = Σ PosAccountEntry.amount (geri alınmamış): harcama eksi, tahsilat
 * artı. Harcama sonrası bakiye < 0 iken `allowNegative=false` → 422
 * ACCOUNT_LIMIT; `creditLimit` varsa bakiye < −limit → 422 ACCOUNT_LIMIT.
 * Limit, POS_ACCOUNT_MANAGE yetkili kişinin yerinde PIN onayıyla aşılır
 * (onay kaydı yazılır). Kardo'da istemcide ne müşteri seçimi ne limit
 * denetimi var (K kod/B:168); burada ikisi de sunucuda.
 */
import { BadRequestException, ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { addDays, localClock, zonedInstant } from '../common/clock';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { link, loadBook, loadRows, matchBook, openDebts, releaseOver, type MatchEntry, type MatchLink } from './account-matching';
import type { KindInput, KindResult, PaymentRef } from './payment-kinds';
import type { StaffCtx } from './pos-auth.service';
import { corporateFor, corporateGate, recordUsage } from './corporate/corporate-db';
import { tmsg } from '../i18n/msg';
import { GIFT_PROVIDER, prepareGiftPayment, returnToCard } from './gift-cards/gift-card-db';
import { moneyText } from './money';

/** Tahsilat yöntemleri (Kardo AddBalance: K kod/B:170). */
export const COLLECT_METHODS = ['CASH', 'CARD', 'EFT', 'PAID_TO_ACCOUNT', 'OTHER'] as const;
export type CollectMethod = (typeof COLLECT_METHODS)[number];
/** Panelden alınabilenler: hiçbir kasaya girmeyen para. Nakit çekmecede, kart cihazın gün sonunda sayılır. */
export const PANEL_COLLECT_METHODS: readonly CollectMethod[] = ['EFT', 'PAID_TO_ACCOUNT', 'OTHER'];
export const COLLECT_METHOD_LABEL: Record<CollectMethod, string> = {
  CASH: 'Nakit',
  CARD: 'Kredi kartı',
  EFT: 'EFT / havale',
  PAID_TO_ACCOUNT: 'Hesaba ödeme',
  OTHER: 'Diğer',
};
export const ENTRY_KIND_LABEL: Record<string, string> = { CHARGE: 'Harcama', COLLECTION: 'Tahsilat', ADJUST: 'Düzeltme' };

type EntryKind = { kind: string; reversesId?: string | null; reversal?: unknown };
export const entryLabel = (e: EntryKind) => (e.reversesId ? tmsg('Tahsilat iadesi') : ENTRY_KIND_LABEL[e.kind] ?? e.kind);
/** Geri alınan tahsilatın bilgisi ve geri veren satırın bağı; öteki satırlarda alan yoktur. */
export const reversalView = (e: EntryKind) => ({ ...(e.reversal ? { reversal: e.reversal as CollectionReversal } : {}), ...(e.reversesId ? { reversesId: e.reversesId } : {}) });
/** İndirim satırını tahsilata bağlayan not (kayıtta kimlikle durur, eşleştirme ona dayanır). */
export const discountNote = (entryId: string) => DISCOUNT_NOTE + entryId;
const DISCOUNT_NOTE = 'Tahsilat indirimi · ';
/** Kişiye gösterilen not: bağ taşıyan satırda kayıt kimliği görünmez. */
export const noteView = (e: { kind: string; note: string | null }) => (e.kind === 'ADJUST' && e.note?.startsWith(DISCOUNT_NOTE) ? tmsg('Tahsilat indirimi') : e.note);
export interface CollectionReversal { at: string; byName: string; reason: string; entryId: string | null }

/** Vade günü girilmemiş caride borcun vadesi (gün). */
export const DEFAULT_TERM_DAYS = 30;
const DAY_MS = 86_400_000;


export interface LimitInfo {
  balance: number;
  allowNegative: boolean;
  creditLimit: number | null;
}

/**
 * Harcamanın limit denetimi. `remaining`: bu caride daha ne kadar harcanabilir
 * (null: sınırsız).
 */
export function limitCheck(p: LimitInfo, charge: number): { ok: boolean; after: number; remaining: number | null } {
  const after = p.balance - charge;
  const remaining = !p.allowNegative ? Math.max(0, p.balance) : p.creditLimit === null ? null : Math.max(0, p.balance + p.creditLimit);
  if (charge <= 0) return { ok: true, after, remaining };
  if (after >= 0) return { ok: true, after, remaining };
  if (!p.allowNegative) return { ok: false, after, remaining };
  if (p.creditLimit !== null && after < -p.creditLimit) return { ok: false, after, remaining };
  return { ok: true, after, remaining };
}

/** Harcanabilecek kalan tutar (null: sınırsız). */
export const remainingLimit = (p: LimitInfo) => limitCheck(p, 0).remaining;

/**
 * Vadesi geçmiş borç: tahsilatlar en eski harcamadan başlayarak düşülür
 * (FIFO); kapanmamış harcamalardan vadesi (tarih + vade günü) geçenlerin
 * kalanı toplanır.
 */
export function overdueOf(entries: { amount: number; createdAt: Date }[], termDays: number, now: Date): { overdue: boolean; overdueAmount: number; oldestDueAt: Date | null } {
  let credit = entries.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const charges = entries.filter((e) => e.amount < 0).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let overdueAmount = 0;
  let oldestDueAt: Date | null = null;
  for (const c of charges) {
    const owed = -c.amount;
    const covered = Math.min(owed, credit);
    credit -= covered;
    const open = owed - covered;
    if (open <= 0) continue;
    const due = new Date(c.createdAt.getTime() + termDays * DAY_MS);
    if (!oldestDueAt) oldestDueAt = due;
    if (due.getTime() < now.getTime()) overdueAmount += open;
  }
  return { overdue: overdueAmount > 0, overdueAmount, oldestDueAt };
}

/** Carilerin bakiyesi (geri alınmamış hareketlerin toplamı). */
export async function accountBalances(tx: Tx, partyIds: string[]): Promise<Map<string, number>> {
  if (!partyIds.length) return new Map();
  const g = await tx.posAccountEntry.groupBy({ by: ['partyId'], where: { partyId: { in: partyIds }, reversedAt: null }, _sum: { amount: true } });
  return new Map(g.map((r) => [r.partyId, r._sum.amount ?? 0]));
}

/** Carilerin bakiye, limit ve vade özeti (liste ve rozet). */
export async function accountSummaries(
  tx: Tx,
  parties: { id: string; allowNegative: boolean; creditLimit: number | null; paymentTermDays: number | null }[],
  now = new Date(),
): Promise<Map<string, { balance: number; remainingLimit: number | null; overdue: boolean; overdueAmount: number; lastEntryAt: Date | null }>> {
  const out = new Map<string, { balance: number; remainingLimit: number | null; overdue: boolean; overdueAmount: number; lastEntryAt: Date | null }>();
  if (!parties.length) return out;
  const { entries: rows, links } = await loadRows(tx, parties.map((p) => p.id));
  const by = new Map<string, MatchEntry[]>(parties.map((p) => [p.id, []]));
  for (const r of rows) by.get(r.partyId)?.push(r);
  const linksOf = new Map<string, MatchLink[]>(parties.map((p) => [p.id, []]));
  for (const l of links) linksOf.get(l.partyId)?.push(l);
  for (const p of parties) {
    const list = by.get(p.id) ?? [];
    const balance = list.reduce((a, e) => a + e.amount, 0);
    const o = overdueOf(openDebts(matchBook(list, linksOf.get(p.id) ?? [])), p.paymentTermDays ?? DEFAULT_TERM_DAYS, now);
    const last = list.reduce<Date | null>((a, e) => (!a || e.createdAt > a ? e.createdAt : a), null);
    out.set(p.id, { balance, remainingLimit: remainingLimit({ balance, allowNegative: p.allowNegative, creditLimit: p.creditLimit }), overdue: o.overdue, overdueAmount: o.overdueAmount, lastEntryAt: last });
  }
  return out;
}

/** İşletmede satış ekranında cari açık mı. */
export async function accountsEnabled(tx: Tx, businessId: string): Promise<boolean> {
  const p = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { accountsEnabled: true } });
  return !!p?.accountsEnabled;
}

export const accountsDisabled = () => new ConflictException({ statusCode: 409, code: 'ACCOUNTS_DISABLED', message: 'Bu işletmede satış ekranından cari hesap kullanımı kapalı.' });

/** Cariye yazar (ACCOUNT ödemesi). Ödeme kaydıyla aynı işlemde. */
export async function prepareAccountPayment(i: KindInput): Promise<KindResult> {
  const { tx, ctx, ticket } = i;
  // Hediye kartı: parası kart grubunun carisinde durur, satış ekranı cari ayarına bağlı değildir.
  if (i.provider === GIFT_PROVIDER) return prepareGiftPayment(i);
  if (i.dto.giftCardNumber) throw new BadRequestException({ statusCode: 400, code: 'GIFT_CARD_METHOD', message: tmsg('Kart numarası yalnız hediye kartı ödeme yöntemiyle kullanılır.') });
  if (!(await accountsEnabled(tx, ticket.businessId))) throw accountsDisabled();
  // Anlaşmalı şirket: çalışan kodu verildiyse cari şirketin carisidir.
  const corp = await corporateFor(i);
  const partyId = corp?.company.partyId ?? i.dto.partyId ?? ticket.partyId;
  if (!partyId) throw new BadRequestException({ statusCode: 400, code: 'ACCOUNT_REQUIRED', message: 'Cariye yazmak için müşteri seçin.' });
  // Aynı cariye eşzamanlı iki harcama limiti birlikte aşmasın.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM ledger_parties WHERE id = ${partyId}::uuid FOR UPDATE`);
  const party = await tx.ledgerParty.findUnique({ where: { id: partyId } });
  if (!party || party.businessId !== ticket.businessId || party.archivedAt || !party.posAccount) {
    throw new BadRequestException({ statusCode: 400, code: 'ACCOUNT_INVALID', message: 'Bu cari satış ekranında kullanılamıyor (cari kartında "satış ekranında cari" açık olmalı).' });
  }
  const gate = corp ? await corporateGate(i, corp, (a) => recordApproval(tx, ctx, ticket, a)) : null;
  const balance = (await accountBalances(tx, [party.id])).get(party.id) ?? 0;
  const check = limitCheck({ balance, allowNegative: party.allowNegative, creditLimit: party.creditLimit }, i.amount);
  let approvalId: string | null = null;
  if (!check.ok) {
    const a = i.approver;
    const branch = { id: ctx.branchId, businessId: ctx.businessId };
    if (!a) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: 'ACCOUNT_LIMIT',
        message: party.allowNegative
          ? tmsg('{name} carisinin limiti yetmiyor: kalan limit {remaining}, ödeme {amount}. Cari yetkilisinin onayıyla aşılabilir.', { name: party.name, remaining: moneyText(check.remaining ?? 0, ctx.currency), amount: moneyText(i.amount, ctx.currency) })
          : tmsg('{name} carisi eksi bakiyeye izin vermiyor: bakiye {balance}, ödeme {amount}. Cari yetkilisinin onayıyla aşılabilir.', { name: party.name, balance: moneyText(balance, ctx.currency), amount: moneyText(i.amount, ctx.currency) }),
        partyId: party.id,
        partyName: party.name,
        balance,
        creditLimit: party.creditLimit,
        allowNegative: party.allowNegative,
        remainingLimit: check.remaining,
        amount: i.amount,
        approvable: true,
        permission: 'POS_ACCOUNT_MANAGE',
      });
    }
    if (!a.access.coversBranch('POS_ACCOUNT_MANAGE', branch)) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: tmsg('{fullName} cari limitini onaylayamaz (cari yönetme yetkisi yok).', { fullName: a.fullName }) });
    }
    approvalId = await recordApproval(tx, ctx, ticket, {
      action: 'ACCOUNT_LIMIT',
      amount: i.amount,
      reasons: ['LIMIT'],
      approver: a,
      summary: `Cari limiti aşıldı: ${party.name} · ${moneyText(i.amount, ctx.currency)} (bakiye ${moneyText(balance, ctx.currency)} → ${moneyText(check.after, ctx.currency)})`,
    });
  }
  const charge = await tx.posAccountEntry.create({
    data: {
      accountId: ctx.accountId,
      businessId: ticket.businessId,
      partyId: party.id,
      branchId: ticket.branchId,
      kind: 'CHARGE',
      amount: -i.amount,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      paymentId: i.paymentId,
      byMembershipId: ctx.membershipId,
      byName: ctx.staffName,
      terminalId: ctx.terminalId,
      businessDate: ticket.businessDate,
    },
  });
  await useAdvance(tx, charge, ctx.staffName);
  if (gate) await recordUsage(i, gate);
  return {
    data: { partyId: party.id },
    payload: { partyId: party.id, partyName: party.name, balanceBefore: balance, balanceAfter: check.after, limitApproved: !!approvalId, ...(gate ? { corporateCompanyId: gate.resolved.company.id, corporateEmployeeId: gate.resolved.employee.id, corporateLimitApproved: !!gate.approvalId } : {}) },
    approvalId: approvalId ?? gate?.approvalId ?? null,
  };
}

/** Yeni borç, carinin duran avansından kapanır. Eşleşmemiş eski tahsilat kendiliğinden bağlanmaz. */
async function useAdvance(tx: Tx, charge: { id: string; accountId: string; businessId: string; partyId: string }, byName: string) {
  const { id, accountId, businessId, partyId } = charge;
  if (!await tx.posAccountEntry.count({ where: { partyId, reversedAt: null, amount: { gt: 0 }, matching: { not: Prisma.DbNull } } })) return;
  const book = await loadBook(tx, partyId);
  const debt = book.debts.find((d) => d.entryId === id)!;
  await link(tx, { accountId, businessId, partyId, byName }, book.credits.filter((c) => !c.legacy), [debt], new Map([[id, debt.remaining - debt.covered]]));
}

/** Ödeme silinince ya da iade edilince cari harcamayı (tamamen ya da kısmen) geri alır. */
export async function reverseAccountPayment(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'businessId' | 'staffName' | 'membershipId'>, p: PaymentRef, amount: number, why: string): Promise<void> {
  const charge = await tx.posAccountEntry.findFirst({ where: { paymentId: p.id, kind: 'CHARGE' } });
  if (!charge || charge.reversedAt || amount <= 0) return;
  const back = await tx.posAccountEntry.aggregate({ where: { paymentId: p.id, kind: 'ADJUST', reversedAt: null }, _sum: { amount: true } });
  const already = back._sum.amount ?? 0;
  const give = Math.min(amount, -charge.amount - already);
  if (give <= 0) return;
  await returnToCard(tx, ctx, p, give, why);
  if (already === 0 && give === -charge.amount) {
    await tx.posAccountEntry.update({ where: { id: charge.id }, data: { reversedAt: new Date(), note: why.slice(0, 200) } });
    await releaseOver(tx, charge.id, 0, why);
    return;
  }
  await tx.posAccountEntry.create({
    data: {
      accountId: ctx.accountId,
      businessId: charge.businessId,
      partyId: charge.partyId,
      branchId: charge.branchId,
      kind: 'ADJUST',
      amount: give,
      ticketId: charge.ticketId,
      ticketNumber: charge.ticketNumber,
      paymentId: p.id,
      note: why.slice(0, 200),
      byMembershipId: ctx.membershipId,
      byName: ctx.staffName,
      businessDate: charge.businessDate,
    },
  });
  await releaseOver(tx, charge.id, -charge.amount - already - give, why);
}

/** Yerinde onay kaydı (ticket-ops `gate` ile aynı biçim): onay kaydını yazar, kimliğini döner. */
export async function recordApproval(
  tx: Tx,
  ctx: StaffCtx,
  ticket: { id: string; number: number } | null,
  i: { action: string; amount: number; reasons: string[]; approver: { membershipId: string; fullName: string }; summary: string },
): Promise<string> {
  const row = await tx.posApproval.create({
    data: {
      accountId: ctx.accountId,
      businessId: ctx.businessId,
      branchId: ctx.branchId,
      ticketId: ticket?.id ?? null,
      ticketNumber: ticket?.number ?? null,
      action: i.action,
      amount: i.amount,
      reasons: i.reasons,
      method: 'PIN',
      status: 'APPROVED',
      requestedByMembershipId: ctx.membershipId,
      requestedByName: ctx.staffName,
      approverMembershipId: i.approver.membershipId,
      approverName: i.approver.fullName,
      terminalId: ctx.terminalId,
      terminalName: ctx.terminalName,
      summary: i.summary.slice(0, 300),
    },
  });
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.approval_granted', entityType: 'PosTicket', entityId: ticket?.id ?? row.id, meta: { action: i.action, amount: i.amount, approver: i.approver.fullName, number: ticket?.number ?? null } });
  return row.id;
}

/** Panel cari kartı: satış ekranı cari özeti (bakiye eksi: borç). */
export async function posAccountSummary(tx: Tx, p: { id: string; posAccount: boolean; allowNegative: boolean; creditLimit: number | null; paymentTermDays: number | null }) {
  const s = (await accountSummaries(tx, [p])).get(p.id)!;
  const count = await tx.posAccountEntry.count({ where: { partyId: p.id } });
  return { enabled: p.posAccount, balance: s.balance, remainingLimit: s.remainingLimit, overdue: s.overdue, overdueAmount: s.overdueAmount, lastEntryAt: s.lastEntryAt, entryCount: count };
}

/**
 * Panel ekstresi: satış ekranı cari hareketleri (fişe bağlı). Açılış bakiyesi
 * aralık öncesinin toplamıdır; satırlar eskiden yeniye, yürüyen bakiyeyle.
 * `saleId` fişin satış kaydı (`/panel/fisler?saleId=`).
 */
export async function posStatementRows(tx: Tx, partyId: string, range: { from: string | null; to: string | null }, branchIds: string[]) {
  const scope: Prisma.PosAccountEntryWhereInput = { partyId, OR: [{ branchId: { in: branchIds } }, { branchId: null }] };
  // Hareketin günü kayıtlı iş günüdür; taşımayan eski harekette işletmenin saatindeki gün.
  const party = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { business: { select: { timezone: true } } } });
  const tz = party?.business.timezone ?? 'Europe/Istanbul';
  const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
  const opening = range.from
    ? ((await tx.posAccountEntry.aggregate({
        where: { ...scope, reversedAt: null, AND: [{ OR: [{ businessDate: { lt: day(range.from) } }, { businessDate: null, createdAt: { lt: zonedInstant(range.from, 0, tz) } }] }] },
        _sum: { amount: true },
      }))._sum.amount ?? 0)
    : 0;
  const inRange: Prisma.PosAccountEntryWhereInput = {
    OR: [
      { businessDate: { not: null, ...(range.from ? { gte: day(range.from) } : {}), ...(range.to ? { lte: day(range.to) } : {}) } },
      { businessDate: null, ...(range.from || range.to ? { createdAt: { ...(range.from ? { gte: zonedInstant(range.from, 0, tz) } : {}), ...(range.to ? { lt: zonedInstant(addDays(range.to, 1), 0, tz) } : {}) } } : {}) },
    ],
  };
  const entries = await tx.posAccountEntry.findMany({
    where: { ...scope, AND: [inRange] },
    orderBy: { createdAt: 'asc' },
    take: 5000,
  });
  const ticketIds = [...new Set(entries.map((e) => e.ticketId).filter((x): x is string => !!x))];
  const tickets = ticketIds.length ? await tx.posTicket.findMany({ where: { id: { in: ticketIds } }, select: { id: true, saleId: true } }) : [];
  const saleOf = new Map(tickets.map((t) => [t.id, t.saleId]));
  const branches = await tx.branch.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.branchId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  let running = opening;
  const rows = entries.map((e) => {
    if (!e.reversedAt) running += e.amount;
    return {
      id: e.id,
      date: e.businessDate ? e.businessDate.toISOString().slice(0, 10) : localClock(e.createdAt, tz).day,
      createdAt: e.createdAt,
      kind: e.kind,
      kindLabel: entryLabel(e),
      method: e.method,
      methodLabel: e.method ? (COLLECT_METHOD_LABEL[e.method as CollectMethod] ?? e.method) : null,
      ticketId: e.ticketId,
      ticketNumber: e.ticketNumber,
      saleId: e.ticketId ? (saleOf.get(e.ticketId) ?? e.saleId) : e.saleId,
      ...reversalView(e),
      branchName: e.branchId ? (branchName.get(e.branchId) ?? null) : null,
      note: noteView(e),
      byName: e.byName,
      /** Borç (harcama) ve alacak (tahsilat) — müşterinin bize borcu açısından. */
      debit: e.amount < 0 ? -e.amount : 0,
      credit: e.amount > 0 ? e.amount : 0,
      reversed: !!e.reversedAt,
      balance: running,
    };
  });
  return { opening, closing: running, rows, truncated: entries.length >= 5000 };
}
