/**
 * Hediye ve ön ödemeli kart (docs/sozlesme/hediye-karti.md): bakiye ve ödeme.
 *
 * Kartın parası grubunun carisinde durur; her kart hareketi aynı işlemde cari
 * hareketiyle birlikte yazılır. Kural: carinin bakiyesi = grubun kartlarının
 * bakiyeleri toplamı. Yükleme ciro değildir, ciro harcandığında yazılır.
 *
 * Kilit sırası: adisyon, (iadede cari), kart, kasa.
 */
import { BadRequestException, ConflictException, HttpException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type PosGiftCard, type PosGiftCardGroup } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { codeMatches, MAX_CODE_ATTEMPTS } from '../../phone/phone-code';
import { codeLocked, countWrongCode, tooManyCodes } from '../code-misses';
import { businessDayAt } from '../drawer/session-day';
import type { KindInput, KindResult, PaymentRef } from '../payment-kinds';
import type { StaffCtx } from '../pos-auth.service';
import { moneyText } from '../money';

/** Bu sağlayıcıyı taşıyan cari yöntemi yalnız kart numarasıyla ödeme alır. */
export const GIFT_PROVIDER = 'GIFT_CARD';

export const ENTRY_KINDS = ['LOAD', 'LOAD_BACK', 'GRANT', 'SPEND', 'RETURN', 'RESET'] as const;
export type GiftEntryKind = (typeof ENTRY_KINDS)[number];

export type GiftCard = PosGiftCard & { group: PosGiftCardGroup };

export const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** Okutulan ya da elle yazılan numara: boşluk, tire ve büyük-küçük harf önemsizdir. */
export const cardKey = (typed: string) => typed.replace(/[\s-]/g, '').toUpperCase();
/** Fiş, olay ve denetim kaydında görünen hali. */
export const maskCard = (number: string) => `•••• ${number.slice(-4)}`;

export const cardNotFound = () => new NotFoundException({ statusCode: 404, code: 'GIFT_CARD_NOT_FOUND', message: tmsg('Kart bulunamadı. Numarayı kontrol edin.') });
const refuse = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

export type CardState = 'ACTIVE' | 'BLOCKED' | 'EXPIRED' | 'ARCHIVED';
export function cardState(c: { blockedAt: Date | null; expiresOn: Date | null }, g: { archivedAt: Date | null }, day: string): CardState {
  if (g.archivedAt) return 'ARCHIVED';
  if (c.blockedAt) return 'BLOCKED';
  return c.expiresOn && dayText(c.expiresOn) < day ? 'EXPIRED' : 'ACTIVE';
}

/** Kart bugün bu şubede kullanılabilir mi. */
export function assertUsable(c: GiftCard, day: string, branchId: string | null) {
  const state = cardState(c, c.group, day);
  if (state === 'BLOCKED') throw refuse('GIFT_CARD_BLOCKED', tmsg('Kart kullanıma kapalı.'));
  if (state === 'EXPIRED') throw refuse('GIFT_CARD_EXPIRED', tmsg('Kartın süresi {tarih} günü doldu.', { tarih: dayText(c.expiresOn!).split('-').reverse().join('.') }));
  if (state === 'ARCHIVED') throw refuse('GIFT_CARD_ARCHIVED', tmsg('Kart grubu kaldırılmış.'));
  if (branchId && c.group.branchIds.length && !c.group.branchIds.includes(branchId)) throw refuse('GIFT_CARD_BRANCH', tmsg('Bu kart bu şubede geçmiyor.'));
}

/** Günlük kartın bugün görünen bakiyesi; ilk hareket gelene kadar satırda dünkü bakiye durur. */
export const balanceOn = (c: Pick<PosGiftCard, 'balance' | 'balanceDay'>, g: Pick<PosGiftCardGroup, 'dailyAmount'>, day: string) =>
  g.dailyAmount !== null && dayText(c.balanceDay) < day ? g.dailyAmount : c.balance;

export interface GiftActor {
  accountId: string;
  branchId: string | null;
  byName: string;
  membershipId: string | null;
  terminalId?: string | null;
}
export const actorOf = (ctx: Pick<StaffCtx, 'accountId' | 'branchId' | 'staffName' | 'membershipId'> & { terminalId?: string }): GiftActor =>
  ({ accountId: ctx.accountId, branchId: ctx.branchId, byName: ctx.staffName, membershipId: ctx.membershipId, terminalId: ctx.terminalId || null });

export interface Move {
  id?: string;
  card: { id: string; balance: number };
  kind: GiftEntryKind;
  amount: number;
  note?: string | null;
  method?: string | null;
  reversesId?: string | null;
  /** Bonusu doğuran yükleme. */
  loadId?: string | null;
  paymentId?: string | null;
  ticketId?: string | null;
  ticketNumber?: number | null;
  batchId?: string | null;
}

/**
 * Hareketleri yazar ve kilitli kartların bakiyesini günceller; `card.balance`
 * yerinde değişir. Cari satırını çağıran yazar. Bakiye eksiye düşemez.
 */
export async function post(tx: Tx, actor: GiftActor, group: Pick<PosGiftCardGroup, 'id' | 'businessId'>, day: string, moves: Move[]) {
  const live = moves.filter((m) => m.amount !== 0);
  if (!live.length) return;
  const rows = live.map((m) => {
    m.card.balance += m.amount;
    return {
      id: m.id ?? randomUUID(), accountId: actor.accountId, businessId: group.businessId, groupId: group.id, cardId: m.card.id, branchId: actor.branchId,
      kind: m.kind, amount: m.amount, balanceAfter: m.card.balance, method: m.method ?? null, note: m.note?.slice(0, 200) || null, reversesId: m.reversesId ?? null, loadId: m.loadId ?? null,
      paymentId: m.paymentId ?? null, ticketId: m.ticketId ?? null, ticketNumber: m.ticketNumber ?? null, batchId: m.batchId ?? null, byName: actor.byName, businessDate: dbDay(day),
    };
  });
  if (rows.some((r) => r.balanceAfter < 0)) throw refuse('GIFT_CARD_BALANCE_LOW', tmsg('Kartta bu kadar bakiye yok.'));
  await tx.posGiftCardEntry.createMany({ data: rows });
  const cards = [...new Map(live.map((m) => [m.card.id, m.card.balance]))];
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_gift_cards c SET balance = x.balance, balance_day = GREATEST(c.balance_day, ${day}::date), updated_at = now()
    FROM unnest(${cards.map((x) => x[0])}::uuid[], ${cards.map((x) => x[1])}::int[]) AS x(id, balance)
    WHERE c.account_id = ${actor.accountId}::uuid AND c.id = x.id`);
}

/** Bedelsiz verilen ya da geri düşen bakiyenin cari satırı. */
export async function partyAdjust(tx: Tx, actor: GiftActor, group: Pick<PosGiftCardGroup, 'partyId' | 'businessId'>, day: string, amount: number, note: string) {
  if (!amount) return;
  await tx.posAccountEntry.create({ data: {
    accountId: actor.accountId, businessId: group.businessId, partyId: group.partyId, branchId: actor.branchId, kind: 'ADJUST', amount, note: note.slice(0, 200),
    byMembershipId: actor.membershipId, byName: actor.byName, terminalId: actor.terminalId ?? null, businessDate: dbDay(day),
  } });
}

/** Günlük kartların bakiyesini yeni iş gününe geçirir; kartlar kilitli olmalı. */
export async function rollDay(tx: Tx, actor: GiftActor, group: PosGiftCardGroup, day: string, cards: PosGiftCard[]) {
  if (group.dailyAmount === null) return;
  const daily = group.dailyAmount;
  const stale = cards.filter((c) => dayText(c.balanceDay) < day);
  if (!stale.length) return;
  const net = stale.reduce((a, c) => a + daily - c.balance, 0);
  const note = 'Günlük bakiye';
  await post(tx, actor, group, day, stale.flatMap((card): Move[] => [{ card, kind: 'RESET', amount: -card.balance, note }, { card, kind: 'GRANT', amount: daily, note }]));
  await tx.posGiftCard.updateMany({ where: { id: { in: stale.map((c) => c.id) }, balanceDay: { lt: dbDay(day) } }, data: { balanceDay: dbDay(day) } });
  for (const c of stale) c.balanceDay = dbDay(day);
  await partyAdjust(tx, actor, group, day, net, note);
}

/**
 * Kartları hep kimlik sırasıyla kilitler, sonra okur. Kilit sırası her yerde cari, sonra karttır: iade ve
 * ödeme silme cariyi önceden kilitler, cari satırı yazmak da onu bekler. Grup kaldırma da cariyi kilitler;
 * bekleyen işlem grubu kaldırılmış okur.
 */
export async function lockCards(tx: Tx, ids: string[]): Promise<GiftCard[]> {
  if (!ids.length) return [];
  await tx.$queryRaw(Prisma.sql`SELECT p.id FROM ledger_parties p
    WHERE p.id IN (SELECT g.party_id FROM ${idList(ids)} JOIN pos_gift_cards c ON c.id = w.id JOIN pos_gift_card_groups g ON g.id = c.group_id) ORDER BY p.id FOR KEY SHARE OF p`);
  await tx.$queryRaw(Prisma.sql`SELECT c.id FROM ${idList(ids)} JOIN pos_gift_cards c ON c.id = w.id ORDER BY c.id FOR UPDATE OF c`);
  return tx.posGiftCard.findMany({ where: { id: { in: ids } }, include: { group: true }, orderBy: { id: 'asc' } });
}

export const findCard = (tx: Tx, businessId: string, typed: string) =>
  tx.posGiftCard.findUnique({ where: { businessId_number: { businessId, number: cardKey(typed) } }, include: { group: true } });

/**
 * Numarayı arar; bulunamayan numara yanlış deneme sayılır. Hata döndürülür,
 * fırlatılmaz: sayaç kalmalıdır.
 */
export async function cardAttempt(tx: Tx, ctx: StaffCtx, typed: string): Promise<GiftCard | HttpException | null> {
  if (await codeLocked(tx, ctx)) return tooManyCodes();
  const card = await findCard(tx, ctx.businessId, typed);
  if (card) return card;
  return (await countWrongCode(tx, ctx)) ? tooManyCodes() : null;
}

// ---- Onay kodu ----

const codeExpired = () => new BadRequestException({ statusCode: 400, code: 'CODE_EXPIRED', message: 'Kodun süresi doldu ya da kod istenmedi. Yeni kod gönderin.' });

/** Kodu dener; hata döndürülür, fırlatılmaz: sayaç kalmalıdır. */
export async function checkCardCode(tx: Tx, cardId: string, typed: string): Promise<{ id: string } | HttpException> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_gift_cards WHERE id = ${cardId}::uuid FOR UPDATE`);
  const row = await tx.posGiftCardCode.findFirst({ where: { cardId, usedAt: null }, orderBy: { createdAt: 'desc' } });
  if (!row || row.expiresAt < new Date()) return codeExpired();
  if (row.attempts >= MAX_CODE_ATTEMPTS) return new BadRequestException({ statusCode: 400, code: 'CODE_LOCKED', message: 'Çok fazla yanlış deneme. Yeni kod gönderin.' });
  const digits = typed.replace(/\D/g, '');
  if (!/^\d{6}$/.test(digits) || !codeMatches(row.id, digits, row.codeHash)) {
    await tx.posGiftCardCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return new BadRequestException({ statusCode: 400, code: 'WRONG_CODE', message: 'Kod yanlış.' });
  }
  return { id: row.id };
}

// ---- Ödeme ----

/** Kartla ödeme: cariye harcama, karta düşüş; ödeme kaydıyla aynı işlemde. */
export async function prepareGiftPayment(i: KindInput): Promise<KindResult> {
  const { tx, ctx, ticket } = i;
  const typed = i.dto.giftCardNumber;
  if (!typed) throw new BadRequestException({ statusCode: 400, code: 'GIFT_CARD_REQUIRED', message: tmsg('Kart numarasını okutun ya da yazın.') });
  const found = await findCard(tx, ticket.businessId, typed);
  if (!found) throw cardNotFound();
  const [card] = await lockCards(tx, [found.id]);
  const day = await businessDayAt(tx, ctx.accountId, ctx.branchId, new Date());
  assertUsable(card, day, ticket.branchId);
  const actor = actorOf(ctx);
  await rollDay(tx, actor, card.group, day, [card]);
  if (card.balance < i.amount) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'GIFT_CARD_BALANCE', message: tmsg('Kartın bakiyesi yetmiyor: bakiye {bakiye}, ödeme {tutar}. Kalanı başka yöntemle alın.', { bakiye: moneyText(card.balance, ctx.currency), tutar: moneyText(i.amount, ctx.currency) }), balance: card.balance, amount: i.amount, approvable: false });
  }
  if (card.group.smsRequired) {
    const id = i.proof?.giftCard?.cardId === card.id ? i.proof.giftCard.codeId : undefined;
    const spent = id ? await tx.posGiftCardCode.updateMany({ where: { id, cardId: card.id, usedAt: null }, data: { usedAt: new Date() } }) : { count: 0 };
    if (spent.count !== 1) throw new BadRequestException({ statusCode: 400, code: 'GIFT_CARD_CODE_REQUIRED', message: tmsg('Kart sahibinin telefonuna giden kodu girin.') });
  }
  const before = card.balance;
  const where = { paymentId: i.paymentId, ticketId: ticket.id, ticketNumber: ticket.number };
  await tx.posAccountEntry.create({ data: {
    accountId: ctx.accountId, businessId: ticket.businessId, partyId: card.group.partyId, branchId: ticket.branchId, kind: 'CHARGE', amount: -i.amount, ...where,
    note: maskCard(card.number), byMembershipId: ctx.membershipId, byName: ctx.staffName, terminalId: ctx.terminalId || null, businessDate: ticket.businessDate,
  } });
  await post(tx, actor, card.group, day, [{ card, kind: 'SPEND', amount: -i.amount, ...where }]);
  return {
    data: { partyId: card.group.partyId },
    payload: { giftCard: maskCard(card.number), giftCardGroup: card.group.name, balanceBefore: before, balanceAfter: card.balance },
  };
}

/** Cari harcaması geri alınan kart ödemesinin tutarı karta döner; kapalı ya da süresi dolmuş kart da parasını alır. */
export async function returnToCard(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'staffName' | 'membershipId'>, p: PaymentRef, amount: number, why: string) {
  const spend = await tx.posGiftCardEntry.findFirst({ where: { paymentId: p.id, kind: 'SPEND' } });
  if (!spend) return;
  const [card] = await lockCards(tx, [spend.cardId]);
  const actor: GiftActor = { accountId: ctx.accountId, branchId: spend.branchId, byName: ctx.staffName, membershipId: ctx.membershipId };
  const day = await businessDayAt(tx, ctx.accountId, spend.branchId!, new Date());
  await rollDay(tx, actor, card.group, day, [card]);
  const moves: Move[] = [{ card, kind: 'RETURN', amount, note: why, paymentId: p.id, ticketId: spend.ticketId, ticketNumber: spend.ticketNumber }];
  // Geçmiş günün hakkı bugüne eklenmez.
  const gone = card.group.dailyAmount !== null && dayText(spend.businessDate) < day;
  if (gone) moves.push({ card, kind: 'RESET', amount: -amount, note: 'Geçmiş günün bakiyesi' });
  await post(tx, actor, card.group, day, moves);
  if (gone) await partyAdjust(tx, actor, card.group, day, -amount, 'Geçmiş günün bakiyesi');
}
