/**
 * Ödeme kimliği zinciri (docs/sozlesme/uygulanan-islemler.md): cihaz "kalanı işle, fazlasını iade et"
 * seçeneğinde kalan ödemenin kimliğini öncekinden türetir. Aynı nakit bu kimliklerden herhangi biriyle,
 * başka adisyonda bile gelebilir; yazanlar aynı kilidi alır ve nakdin farkta olup olmadığını buradan okur.
 */
import { ConflictException } from '@nestjs/common';
import type { PosCashDiff } from '@prisma/client';
import { createHash } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { DEVICE_RETURNED, PAYMENT_ABANDONED } from './ops-policy';

/** İstemci de en çok bu kadar halka izler. */
const CHAIN_LIMIT = 16;
const SEQ = 2 ** 48;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Zincirde değişen iki yer (sürüm hanesi ve son 12 hane) verilen değerlerle. */
const withSeq = (id: string, version: string, seq: number) => id.slice(0, 14) + version + id.slice(15, -12) + (((seq % SEQ) + SEQ) % SEQ).toString(16).padStart(12, '0');
const seqOf = (id: string) => parseInt(id.slice(-12), 16);

/** İstemcinin `remainingPaymentId` kuralı (POS-10b kısmi iade sonrası kalan ödemenin anahtarı). */
export function remainingPaymentKey(opId: string): string | null {
  return UUID.test(opId) ? withSeq(opId, '8', seqOf(opId) + 1) : null;
}

/** Art arda kısmi iadelerin türettiği kimlikler (`opId`den sonrakiler). */
export function remainingChain(opId: string): string[] {
  const keys: string[] = [];
  for (let next = remainingPaymentKey(opId.toLowerCase()); next && keys.length < CHAIN_LIMIT; next = remainingPaymentKey(next)) keys.push(next);
  return keys;
}

/** Bu kimliğin türetilmiş olabileceği kimlikler, yakından uzağa. Asıl kimliğin sürüm hanesi bilinmez, hepsi sayılır. */
export function chainOrigins(opId: string): string[] {
  const id = opId.toLowerCase();
  if (!UUID.test(id) || id[14] !== '8') return [];
  const back = Array.from({ length: CHAIN_LIMIT }, (_, i) => seqOf(id) - i - 1);
  return back.flatMap((seq) => [...'0123456789abcdef'].map((version) => withSeq(id, version, seq)));
}

/**
 * Kısmi farkla "alınmadı" diye kapatılmış ödemenin kalanı için kasa farkı anahtarı. Fark kimlik başına
 * tek satırdır; kalan aynı kimlikten hep aynı çıkan bu anahtarla yazılır, tekrarı yeni kayıt açmaz.
 */
export function restDiffKey(opId: string): string {
  const h = createHash('sha256').update(`pos-cash-diff-rest:${opId.toLowerCase()}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Zincirin işlem kilidi: bütün kimlikleri aynı kilidi alır, kendi aralarında sıra gerekmez. Adisyon satırından
 * SONRA, kasa oturumundan ÖNCE alınır; tutan işlem başka adisyon satırı kilitlemez.
 */
export const lockPayChain = (tx: Tx, accountId: string, opId: string) =>
  tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-odeme-zinciri:' + accountId + ':' + withSeq(opId.toLowerCase(), '8', 0)}, 0))::text`;

/**
 * Kapatılmış kimliğin nakdini taşıyan kalan farklar: önce kendi kalanı, sonra türetildiği kimliklerinki
 * (yakından uzağa). Bağ kimlikten gelir, adisyona bakılmaz: ödeme başka adisyona taşınıp orada kapatılmış
 * olabilir. Aranan anahtarlar sayılıdır, tekil dizinden okunur.
 */
export async function restDiffs(tx: Tx, ctx: { accountId: string; branchId: string }, opId: string): Promise<PosCashDiff[]> {
  const own = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: opId } }, select: { type: true } });
  if (own?.type !== PAYMENT_ABANDONED) return [];
  const keys = [opId, ...chainOrigins(opId)].map(restDiffKey);
  const rows = await tx.posCashDiff.findMany({ where: { accountId: ctx.accountId, branchId: ctx.branchId, clientOpId: { in: keys } } });
  return rows.sort((a, b) => keys.indexOf(a.clientOpId) - keys.indexOf(b.clientOpId));
}

/**
 * Zincir kilidi altında: ödeme yoldayken nakdi farka yazıldı mı, işlenirse iki kez sayılır. Cihaz fazlayı farka yazınca
 * kalanı türetilmiş kimlikle kendisi işler; ana kasadan aktarılan kopya kısmi farkta da durur (bkz. `resolvedOnDevice`).
 */
export async function inDeviceDiff(tx: Tx, ctx: { accountId: string; branchId: string }, pay: { clientOpId: string; amount?: number }, relayed: boolean): Promise<boolean> {
  const key = (clientOpId: string) => ({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } } });
  const diff = await tx.posCashDiff.findUnique({ ...key(pay.clientOpId), select: { branchId: true, amount: true } });
  if (diff?.branchId === ctx.branchId && (relayed || diff.amount >= (pay.amount ?? 0))) return true;
  const next = relayed ? remainingPaymentKey(pay.clientOpId.toLowerCase()) : null;
  return !!next && !!(await tx.posTicketPayment.findUnique({ ...key(next), select: { id: true } }));
}

export const inCashDiffText = () => tmsg('Bu nakit kasa farkına yazılmış; ödemeyi yeniden girmeyin. Kasa farkını kontrol edin.');

/** Kapatılmış kimliğin "tutar cihazdan iade edildi" beyanı. */
export async function deviceReturn(tx: Tx, ticketId: string, clientOpId: string) {
  const e = await tx.posTicketEvent.findFirst({
    where: { ticketId, type: DEVICE_RETURNED, payload: { path: ['of'], equals: clientOpId.toLowerCase() } },
    select: { createdAt: true, actorName: true, payload: true },
  });
  return e && { at: e.createdAt, byName: e.actorName, approvedBy: (e.payload as { approvedBy: string }).approvedBy };
}

/** Kapatmanın kendi adisyonundan okunur: ödeme başka adisyona gelmiş olabilir. Başka şubenin beyanı söylenmez. */
export async function closedReturn(tx: Tx, ctx: { accountId: string; branchId: string }, clientOpId: string) {
  const closed = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { type: true, ticketId: true, ticket: { select: { branchId: true } } } });
  return closed?.type === PAYMENT_ABANDONED && closed.ticket.branchId === ctx.branchId ? deviceReturn(tx, closed.ticketId, clientOpId) : null;
}

/** Nakdi kasa farkında olan ödeme gelirse: yeniden girilirse para iki kez sayılır. */
export const paidIntoDiff = () => new ConflictException({ statusCode: 409, code: 'POS_PAYMENT_ABANDONED', message: inCashDiffText() });
