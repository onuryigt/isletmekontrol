/**
 * Kioskta üye girişi (simpra-musteri-baglanti-18).
 *
 * Üye kart kodunu okutarak tanınır. Giriş kiosk oturumuna bağlıdır, kısa sürer
 * ve tek siparişte kullanılır. Kasada kimse bakmadığı için kart kodu yalnız
 * kazandırır. Kazanım burada yazılmaz: sipariş adisyona üyeyle düşer, puanı
 * adisyon ödenince satış kancası bir kez yazar.
 */
import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import type { LoyaltyMember, PosKioskMember } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { expiresAt } from '../../loyalty/loyalty';
import { type BranchedProgram, pooled } from '../../loyalty/loyalty-pool';
import { normalizeMemberCode } from '../../sales/customer-ref';
import { tmsg } from '../../i18n/msg';
import { memberOfRef } from '../loyalty-pay';
import type { TerminalCtx } from '../pos-auth.service';
import { maskCustomer, shortName } from '../tickets.service';

/** Tanınan üye bu kadar süre içinde sipariş vermeli (kiosk oturum anahtarının ömrü kadar). */
export const LOGIN_TTL_MS = 15 * 60_000;
/** Bir kioskta 15 dakikada en çok bu kadar tanınmayan kart kodu. */
export const CARD_MISSES = 10;
const CARD_WINDOW_MS = 15 * 60_000;
const KEEP_MS = 2 * 86_400_000;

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

export type KioskLogin = { row: PosKioskMember; member: LoyaltyMember; ref: string; label: string };

/** Oturumda en son tanınan üye. Siparişte satır kilitlenir ve bir kez harcanır (`useLogin`). */
export async function currentLogin(tx: Tx, s: KioskSession): Promise<KioskLogin> {
  const gone = () => conflict('POS_KIOSK_MEMBER_EXPIRED', 'Üye girişi sona erdi. Yeniden giriş yapın.');
  const row = await tx.posKioskMember.findFirst({ where: { ...scopeOf(s), verifiedAt: { not: null }, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { verifiedAt: 'desc' } });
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

/** Siparişin üye özeti: ilk yanıtta da yinelemede de kayıttan okunur. */
export async function memberResult(tx: Tx, ticketId: string) {
  const t = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { status: true, total: true, paidTotal: true } });
  const pay = await tx.posTicketPayment.findFirst({ where: { ticketId, kind: 'LOYALTY', status: 'SUCCESS' }, select: { amount: true, loyaltyTxId: true }, orderBy: { createdAt: 'asc' } });
  const move = pay?.loyaltyTxId ? await tx.loyaltyTransaction.findUnique({ where: { id: pay.loyaltyTxId }, select: { points: true } }) : null;
  return { amount: pay?.amount ?? 0, points: move ? -move.points : 0, remaining: Math.max(0, t.total - t.paidTotal), paid: t.status === 'PAID' };
}
