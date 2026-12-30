/**
 * Kioskta üye girişi (simpra-satis-112, simpra-musteri-baglanti-18).
 *
 * Üye, kart kodunu okutarak ya da telefonuna gelen kodla tanınır. Giriş kiosk
 * oturumuna bağlıdır, kısa sürer ve tek siparişte kullanılır. Kasada kimse
 * bakmadığı için kart kodu yalnız kazandırır; puan harcamak SMS kodu ister.
 * Kazanım burada yazılmaz: sipariş adisyona üyeyle düşer, puanı adisyon
 * ödenince satış kancası bir kez yazar.
 */
import { markPhoneVerified } from '../../loyalty/redeem-code';
import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import type { LoyaltyMember, PosKioskMember } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { lockRow } from '../../db/row-lock';
import { expiresAt } from '../../loyalty/loyalty';
import { type BranchedProgram, holdMember, holdProgram, pooled } from '../../loyalty/loyalty-pool';
import { codeHash, codeMatches, newPhoneCode, PHONE_WINDOWS, RESEND_COOLDOWN_SECONDS, windowWait } from '../../phone/phone-code';
import { normalizeMemberCode, phoneRefHash } from '../../sales/customer-ref';
import { tmsg } from '../../i18n/msg';
import { activeProgram, expireBalance, loyaltyQuote, memberOfRef } from '../loyalty-pay';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { lockSales } from '../sales-bridge';
import { maskCustomer, type PosTicketsService, shortName } from '../tickets.service';
import { memberLoginOf } from './kiosk-settings';
import type { KioskSettings } from './kiosk-settings.dto';
import type { RequestDto } from '../delivery/delivery.dto';

export const MAX_CODE_ATTEMPTS = 5;
export const CODE_TTL_MS = 5 * 60_000;
/** Tanınan üye bu kadar süre içinde sipariş vermeli (kiosk oturum anahtarının ömrü kadar). */
export const LOGIN_TTL_MS = 15 * 60_000;
/** Bir kioskta 15 dakikada en çok bu kadar tanınmayan kart kodu. */
export const CARD_MISSES = 10;
const CARD_WINDOW_MS = 15 * 60_000;
/** Bir kiosktan saatte en çok bu kadar SMS kodu istenir. */
export const TERMINAL_CODES_PER_HOUR = 20;
const KEEP_MS = 2 * 86_400_000;

const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const tooMany = (code: string, message: string, retryAfterSec: number) => new HttpException({ statusCode: 429, code, message, retryAfterSec }, 429);

export interface KioskSession { term: TerminalCtx; sessionHash: string }
const scopeOf = ({ term, sessionHash }: KioskSession) => ({ accountId: term.accountId, branchId: term.branchId, terminalId: term.terminalId, sessionHash });

/** Aynı kiosktan gelen denemeler sıraya girer (sınır paralel istekte de geçer); eski kayıtlar silinir. */
async function takeTurn(tx: Tx, term: TerminalCtx, now: Date) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kiosk-member:' + term.terminalId},0))`;
  // Şubenin bütün eski kayıtları: kaldırılan kioskunkiler de kalmasın. Başka kioskun sildiği satır beklenmez.
  await tx.$executeRaw`DELETE FROM pos_kiosk_members WHERE id IN (
    SELECT id FROM pos_kiosk_members WHERE account_id = ${term.accountId}::uuid AND branch_id = ${term.branchId}::uuid
      AND created_at < ${new Date(now.getTime() - KEEP_MS)} LIMIT 500 FOR UPDATE SKIP LOCKED)`;
}

/** Kart kodu. Tanınmayan kod sayılsın diye hata fırlatılmaz, döndürülür. */
export async function loginByCard(tx: Tx, s: KioskSession, raw: string): Promise<LoyaltyMember | Error> {
  const now = new Date();
  await takeTurn(tx, s.term, now);
  const misses = await tx.posKioskMember.findMany({
    where: { terminalId: s.term.terminalId, method: 'CARD', memberId: null, createdAt: { gt: new Date(now.getTime() - CARD_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' }, take: CARD_MISSES, select: { createdAt: true },
  });
  if (misses.length >= CARD_MISSES) {
    const wait = Math.max(1, Math.ceil((misses[CARD_MISSES - 1].createdAt.getTime() + CARD_WINDOW_MS - now.getTime()) / 1000));
    return tooMany('POS_KIOSK_MEMBER_LIMIT', tmsg('Çok fazla deneme yapıldı. {dakika} dakika sonra yeniden deneyin.', { dakika: Math.ceil(wait / 60) }), wait);
  }
  const code = normalizeMemberCode(raw);
  const member = code ? await memberOfRef(tx, s.term.businessId, 'c:' + code) : null;
  await tx.posKioskMember.create({ data: {
    ...scopeOf(s), method: 'CARD', memberId: member?.id ?? null, verifiedAt: member ? now : null, createdAt: now,
    expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
  } });
  return member ?? new NotFoundException({ statusCode: 404, code: 'POS_KIOSK_MEMBER_NOT_FOUND', message: 'Bu kart koduyla üye bulunamadı.' });
}

/** SMS kodu hazırlar. Kayıtlı olmayan numara da aynı sınırlara ve yanıta uğrar; kod yalnız üyeye üretilir. */
export async function prepareCode(tx: Tx, s: KioskSession, phone: string) {
  const now = new Date();
  await takeTurn(tx, s.term, now);
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const phoneHash = phoneRefHash(phone);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kiosk-phone:' + s.term.accountId + ':' + phoneHash},0))`;
  const byKiosk = await tx.posKioskMember.findMany({ where: { terminalId: s.term.terminalId, method: 'SMS', createdAt: { gt: hourAgo } }, select: { createdAt: true } });
  const byPhone = await tx.posKioskMember.findMany({ where: { accountId: s.term.accountId, phoneHash, createdAt: { gt: new Date(now.getTime() - 86_400_000) } }, select: { createdAt: true } });
  const wait = Math.max(
    windowWait(byKiosk.map((r) => r.createdAt), now, [{ limit: TERMINAL_CODES_PER_HOUR, ms: 3_600_000 }]),
    windowWait(byPhone.map((r) => r.createdAt), now, PHONE_WINDOWS, RESEND_COOLDOWN_SECONDS),
  );
  if (wait > RESEND_COOLDOWN_SECONDS) throw tooMany('CODE_LIMIT', tmsg('Çok fazla kod istendi. {dakika} dakika sonra yeniden deneyin.', { dakika: Math.ceil(wait / 60) }), wait);
  if (wait > 0) throw tooMany('CODE_COOLDOWN', tmsg('Yeni kod için {saniye} saniye bekleyin.', { saniye: wait }), wait);
  const member = await memberOfRef(tx, s.term.businessId, 'p:' + phoneHash);
  const row = await tx.posKioskMember.create({ data: {
    ...scopeOf(s), method: 'SMS', memberId: member?.id ?? null, phoneHash, createdAt: now, expiresAt: new Date(now.getTime() + CODE_TTL_MS),
  } });
  if (!member) return null;
  const code = newPhoneCode();
  await tx.posKioskMember.update({ where: { id: row.id }, data: { codeHash: codeHash(row.id, code) } });
  return { id: row.id, code };
}

/** SMS kodunu dener. Yanlış deneme sayılsın diye hata fırlatılmaz, döndürülür. */
export async function loginByCode(tx: Tx, s: KioskSession, raw: string): Promise<LoyaltyMember | Error> {
  const expired = () => bad('CODE_EXPIRED', 'Kodun süresi doldu ya da kod istenmedi. Yeni kod gönderin.');
  const last = await tx.posKioskMember.findFirst({ where: { ...scopeOf(s), method: 'SMS', usedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  if (!last) return expired();
  await lockRow(tx, 'pos_kiosk_members', last.id);
  const row = await tx.posKioskMember.findUnique({ where: { id: last.id } });
  const now = new Date();
  if (!row || row.usedAt || row.expiresAt <= now) return expired();
  if (row.attempts >= MAX_CODE_ATTEMPTS) return bad('CODE_LOCKED', 'Çok fazla yanlış deneme. Yeni kod gönderin.');
  const digits = raw.replace(/\D/g, '');
  if (!row.codeHash || !/^\d{6}$/.test(digits) || !codeMatches(row.id, digits, row.codeHash)) {
    await tx.posKioskMember.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return bad('WRONG_CODE', 'Kod yanlış.', { attemptsLeft: MAX_CODE_ATTEMPTS - row.attempts - 1 });
  }
  const member = await memberOfRef(tx, s.term.businessId, 'p:' + row.phoneHash);
  if (!member || member.id !== row.memberId) return expired();
  // Yanıtı kaybolan doğrulama aynı kodla yinelenebilir; süre ilk doğrulamadan sayılır.
  if (!row.verifiedAt) {
    await tx.posKioskMember.update({ where: { id: row.id }, data: { verifiedAt: now, expiresAt: new Date(now.getTime() + LOGIN_TTL_MS) } });
    await markPhoneVerified(tx, member.id, row.createdAt);
  }
  return member;
}

export type KioskLogin = { row: PosKioskMember; member: LoyaltyMember; ref: string; label: string };

/** Oturumda en son tanınan üye. Siparişte satır kilitlenir ve bir kez harcanır (`useLogin`). */
export async function currentLogin(tx: Tx, s: KioskSession): Promise<KioskLogin> {
  const gone = () => conflict('POS_KIOSK_MEMBER_EXPIRED', 'Üye girişi sona erdi. Yeniden giriş yapın.');
  const where = { ...scopeOf(s), verifiedAt: { not: null }, usedAt: null, expiresAt: { gt: new Date() } };
  const last = await tx.posKioskMember.findFirst({ where, orderBy: { verifiedAt: 'desc' }, select: { id: true } });
  // Sıra üye silmeyle aynı: önce giriş, sonra üye. Silme siparişi bekler ya da giriş sona ermiş görünür.
  if (last) await lockRow(tx, 'pos_kiosk_members', last.id);
  const row = last && await tx.posKioskMember.findFirst({ where: { ...where, id: last.id } });
  if (row?.memberId) await holdMember(tx, s.term.businessId, { id: row.memberId });
  const member = row?.memberId ? await tx.loyaltyMember.findFirst({ where: { id: row.memberId, businessId: s.term.businessId, deletedAt: null, archivedAt: null } }) : null;
  if (!row || !member) throw gone();
  // Doğrulanan telefon bu arada başka üyeye geçtiyse sipariş ona yazılmaz.
  if (row.method === 'SMS' && member.phoneHash !== row.phoneHash) throw gone();
  const sms = row.method === 'SMS';
  return { row, member, ref: sms ? 'p:' + row.phoneHash : 'c:' + member.code, label: `${shortName(member.name)} · ${(!sms || !member.phone ? maskCustomer(member.code) : maskCustomer(member.phone)) ?? ''}`.trim() };
}

export async function useLogin(tx: Tx, login: KioskLogin) {
  const r = await tx.posKioskMember.updateMany({ where: { id: login.row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (r.count !== 1) throw conflict('POS_KIOSK_MEMBER_EXPIRED', 'Üye girişi sona erdi. Yeniden giriş yapın.');
}

/** Tanınan üyenin kiosk ekranındaki hali. Telefon, kart kodu ve tam ad kioska dönmez. */
export async function loginView(tx: Tx, member: LoyaltyMember, program: BranchedProgram, method: string, spend: boolean) {
  const p = await pooled(tx, member, program.programBranchId);
  const until = p.balance > 0 ? expiresAt(p.lastActivityAt, program.expiryDays) : null;
  return {
    name: shortName(member.name), method, balance: until && until <= new Date() ? 0 : p.balance,
    program: { type: program.type, name: program.name, stampThreshold: program.stampThreshold, stampReward: program.stampReward, discountRateBp: program.discountRateBp },
    canSpend: spend && method === 'SMS' && !member.frozenAt, expiresInSeconds: LOGIN_TTL_MS / 1000,
  };
}

/** Harcama neden yapılamaz: ekran bu koda göre konuşur. */
export type SpendReason = 'SPEND_OFF' | 'SMS_REQUIRED' | 'FROZEN' | 'NO_METHOD' | 'NOT_ENOUGH' | 'FREQUENCY' | 'NOT_AVAILABLE';
type Order = { id: string; lineIds: string[] };
type Offer = { reason: SpendReason } | { reason: null; memberId: string; methodId: string; amount: number; exact: boolean; lineId?: string; rewards?: { line: number; name: string; amount: number; points: number }[] };

/** Yazılmış (ya da deneme olarak yazılıp geri alınacak) siparişte üyenin kullanabileceği en yüksek tutar. */
async function offer(tx: Tx, ctx: StaffCtx, order: Order, login: KioskLogin, kiosk: KioskSettings, dto: RequestDto): Promise<Offer> {
  if (kiosk.memberSpend === false) return { reason: 'SPEND_OFF' };
  if (login.row.method !== 'SMS') return { reason: 'SMS_REQUIRED' };
  // Üye girdikten sonra kapatılan SMS yolu harcamayı da kapatır.
  if (!memberLoginOf(kiosk, true)?.sms) return { reason: 'SPEND_OFF' };
  const method = await tx.posPaymentMethod.findFirst({ where: { businessId: ctx.businessId, kind: 'LOYALTY', archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
  if (!method) return { reason: 'NO_METHOD' };
  // Ödemenin kendisiyle aynı kilitler: iki kiosk ya da kasa aynı bakiyeyi iki kez kullanamaz.
  await holdProgram(tx, ctx.accountId, ctx.businessId);
  // Üye `currentLogin`den beri tutulur; FOR UPDATE olsaydı aynı üyenin iki kioskı birbirini beklerdi.
  await lockRow(tx, 'loyalty_members', login.member.id);
  const member = await memberOfRef(tx, ctx.businessId, login.ref);
  if (!member || member.id !== login.member.id) return { reason: 'NOT_AVAILABLE' };
  if (member.frozenAt) return { reason: 'FROZEN' };
  const program = await activeProgram(tx, ctx.businessId, ctx.branchId);
  if (program) await expireBalance(tx, program, member);
  const q = await loyaltyQuote(tx, ctx, order.id);
  if (!q.canPay || !q.program || !q.member) return { reason: 'NOT_ENOUGH' };
  if (q.rewards) {
    // Ürün puanı: ödül bir kalemin bir adedidir. Sıra sepetin sırasıdır (aynı anda yazılan satırların sırası belirsizdir).
    const balance = q.member.balance;
    const rewards = q.rewards.filter((r) => r.cost <= balance && order.lineIds.includes(r.lineId))
      .map((r) => ({ line: order.lineIds.indexOf(r.lineId), name: r.name, amount: r.amount, points: r.cost }))
      .sort((x, y) => x.line - y.line);
    const lineId = dto.loyaltyLine === undefined ? undefined : order.lineIds[dto.loyaltyLine];
    const picked = dto.loyaltyLine === undefined ? rewards[0] : rewards.find((r) => order.lineIds[r.line] === lineId);
    if (!picked) return { reason: 'NOT_ENOUGH' };
    return { reason: null, memberId: member.id, methodId: method.id, amount: picked.amount, exact: true, lineId: order.lineIds[picked.line], rewards };
  }
  return q.suggestedAmount > 0 ? { reason: null, memberId: member.id, methodId: method.id, amount: q.suggestedAmount, exact: q.program.type !== 'POINTS' } : { reason: 'NOT_ENOUGH' };
}

const spendOn = (tx: Tx, ctx: StaffCtx, tickets: PosTicketsService, order: Order, o: Extract<Offer, { reason: null }>, amount: number, rehearsal = false) =>
  tickets.payByMember(tx, ctx, order.id, o.memberId, { paymentMethodId: o.methodId, ...(o.lineId ? { mode: 'ITEMS', lines: [{ lineId: o.lineId, quantity: 1 }] } : { mode: 'AMOUNT', amount }) }, rehearsal);

/** Hesap: harcama gerçekten denenir (çağıran işlemi geri alır), yanıttaki sayı siparişteki sayıdır. */
export async function quoteSpend(tx: Tx, ctx: StaffCtx, tickets: PosTicketsService, order: Order, login: KioskLogin, kiosk: KioskSettings, dto: RequestDto) {
  const o = await offer(tx, ctx, order, login, kiosk, dto);
  if (o.reason) return { canSpend: false as const, reason: o.reason };
  const amount = o.exact ? o.amount : Math.min(dto.loyaltyAmount ?? o.amount, o.amount);
  try {
    const paid = await spendOn(tx, ctx, tickets, order, o, amount, true);
    return { canSpend: true as const, reason: null, amount, maxAmount: o.amount, exact: o.exact, points: paid.points, remaining: paid.remaining, ...(o.rewards ? { rewards: o.rewards } : {}) };
  } catch (e) {
    if (!(e instanceof HttpException) || e.getStatus() >= 500) throw e;
    const code = (e.getResponse() as { code?: string }).code;
    return { canSpend: false as const, reason: code === 'LOYALTY_FREQUENCY' ? 'FREQUENCY' as const : 'NOT_AVAILABLE' as const };
  }
}

/** Sipariş: üyenin ekranda gördüğü tutar geçerli değilse sipariş de yazılmaz, hesap yenilenir. */
export async function spend(tx: Tx, ctx: StaffCtx, tickets: PosTicketsService, order: Order, login: KioskLogin, kiosk: KioskSettings, dto: RequestDto, amount: number) {
  const changed = (extra: object = {}) => conflict('POS_KIOSK_LOYALTY_CHANGED', 'Kullanılabilir puan ya da tutar değişti. Hesabı yenileyin.', extra);
  // Satış kaydı üyeden önce: kasadaki ödemeyle aynı sıra. Hesapta (`quoteSpend`) satış yazılmaz, beklenmez.
  await lockSales(tx, ctx);
  const o = await offer(tx, ctx, order, login, kiosk, dto);
  if (o.reason) throw changed({ reason: o.reason });
  if (o.exact ? amount !== o.amount : amount > o.amount) throw changed({ maxAmount: o.amount });
  try {
    await spendOn(tx, ctx, tickets, order, o, amount);
  } catch (e) {
    if (e instanceof HttpException && e.getStatus() < 500) throw changed({ reason: 'NOT_AVAILABLE' });
    throw e;
  }
}

/** Siparişin üye özeti: ilk yanıtta da yinelemede de kayıttan okunur. */
export async function memberResult(tx: Tx, ticketId: string) {
  const t = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { status: true, total: true, paidTotal: true } });
  const pay = await tx.posTicketPayment.findFirst({ where: { ticketId, kind: 'LOYALTY', status: 'SUCCESS' }, select: { amount: true, loyaltyTxId: true }, orderBy: { createdAt: 'asc' } });
  const move = pay?.loyaltyTxId ? await tx.loyaltyTransaction.findUnique({ where: { id: pay.loyaltyTxId }, select: { points: true } }) : null;
  return { amount: pay?.amount ?? 0, points: move ? -move.points : 0, remaining: Math.max(0, t.total - t.paidTotal), paid: t.status === 'PAID' };
}

/**
 * Üyenin siparişinin güncel ödemesi: kasada sonradan alınan ödemeyi ve iadeyi de gösterir. Üyesiz siparişte
 * `undefined`; iptal edilen ya da başka hesapla birleşen adisyonda tutar bu siparişin olmadığı için `null`.
 */
export async function memberPayment(tx: Tx, s: KioskSession, ticket: { id: string; status: string; refundedTotal: number }) {
  if (!await tx.posKioskMember.count({ where: { ...scopeOf(s), usedAt: { not: null } } })) return undefined;
  if (!['OPEN', 'PAID'].includes(ticket.status)) return null;
  return { ...await memberResult(tx, ticket.id), refunded: ticket.refundedTotal };
}
