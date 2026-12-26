/**
 * Misafir kartı: şubenin müşteri kartının (`pos_customers`, telefonla tanınır) rezervasyon yüzü.
 * İkinci bir müşteri defteri yoktur; ad, telefon, üye bağı ve sipariş geçmişi müşteri kartındadır.
 *
 * Gelmeme sayısı ve engel yalnız POS_GUEST_HISTORY izni olana döner. İzni olmayanın yanıtında bu
 * alanlar hiç yoktur ve engelli misafire rezervasyon alırken fark göremez.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma, type PosCustomer } from '@prisma/client';
import { auditMany } from '../../audit/audit';
import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { phoneRefHash } from '../../sales/customer-ref';
import { cardData, linksOf, linkView } from '../delivery/customer-card';
import { holdTypes } from '../delivery/customer-types';
import { phoneOf } from '../delivery/customers';
import { connectionId, type Scope } from '../delivery/drivers';
import type { BranchScope } from './holds';

/** Telefonu ilk kez gelen misafirin müşteri türü; aynı adla tanımlı tür varsa o seçilir. */
const KIND = 'Bireysel';
export const ERASED = 'Silinmiş misafir';
const MEMBER_ERASED = 'Üyelik silindi';

const blockKey = (s: Scope, id: string) => connectionId(s, id) + ':block';
export const sealBlock = (s: Scope, id: string, note: string) => sealConnectionSecret(blockKey(s, id), note);
/** Açılamayan kayıt (anahtar değişmiş) listeyi düşürmez. */
function open(key: string, cipher: string): string | null {
  try { return openConnectionSecret<string>(key, cipher); } catch { return null; }
}
export const guestPhone = (s: Scope, c: Pick<PosCustomer, 'id' | 'phoneCipher'>) => open(connectionId(s, c.id), c.phoneCipher);

export const guestByPhone = (tx: Tx, s: BranchScope, raw: string) => tx.posCustomer.findFirst({ where: { branchId: s.branchId, phoneHash: phoneRefHash(phoneOf(raw)) } });

/**
 * Telefonun kartı; yoksa açılır. Kayıtlı ad değişmez: rezervasyonun kendi adı vardır.
 * Kart, rezervasyon yazılana kadar silinemez: silme bizi bekler, biz silmeyi beklediysek yeni kart açılır.
 */
export async function resolveGuest(tx: Tx, s: BranchScope, raw: string, name: string): Promise<PosCustomer> {
  const phone = phoneOf(raw), phoneHash = phoneRefHash(phone);
  for (let attempt = 0; attempt < 3; attempt++) {
    const [held] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM pos_customers WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid AND phone_hash = ${phoneHash} FOR KEY SHARE`);
    if (held) return tx.posCustomer.findUniqueOrThrow({ where: { id: held.id } });
    const id = randomUUID();
    await holdTypes(tx, s.businessId);
    const data = await cardData(tx, s, { kind: KIND }, null, id, false);
    // Aynı yeni telefon iki rezervasyonla aynı anda gelirse ikisi de ilk karta bağlanır.
    await tx.posCustomer.createMany({ skipDuplicates: true, data: [{ ...data, id, accountId: s.accountId, branchId: s.branchId, name, phoneHash, phoneCipher: sealConnectionSecret(connectionId(s, id), phone) } as Prisma.PosCustomerCreateManyInput] });
  }
  throw new ConflictException({ statusCode: 409, code: 'GUEST_CHANGED', message: tmsg('Misafir kartı bu sırada değişti. Yeniden deneyin.') });
}

export interface GuestStats {
  visits: number;
  lastVisitAt: Date | null;
  noShows: number;
  cancelled: number;
  lastNoShowAt: Date | null;
}
const NONE: GuestStats = { visits: 0, lastVisitAt: null, noShows: 0, cancelled: 0, lastNoShowAt: null };

/** Oturtulan her rezervasyon bir geliştir; adisyonu iptal edildiyse sayılmaz. */
export async function guestStats(tx: Tx, accountId: string, customerIds: string[]): Promise<Map<string, GuestStats>> {
  if (!customerIds.length) return new Map();
  const rows = await tx.$queryRaw<(GuestStats & { customerId: string })[]>(Prisma.sql`
    WITH RECURSIVE mine AS (
      SELECT r.id, r.customer_id, r.status, r.ticket_id, r.starts_at, r.seated_at FROM ${idList(customerIds)} JOIN pos_reservations r ON r.customer_id = w.id WHERE r.account_id = ${accountId}::uuid),
    chain AS (
      SELECT m.id AS rid, m.ticket_id AS tid, 0 AS depth FROM mine m WHERE m.status = 'SEATED' AND m.ticket_id IS NOT NULL
      UNION ALL
      SELECT c.rid, t.merged_into_id, c.depth + 1 FROM chain c JOIN pos_tickets t ON t.id = c.tid WHERE t.status = 'MERGED' AND t.merged_into_id IS NOT NULL AND c.depth < 20),
    undone AS (SELECT c.rid FROM chain c JOIN pos_tickets t ON t.id = c.tid WHERE t.status = 'CANCELLED')
    SELECT m.customer_id AS "customerId",
      (count(*) FILTER (WHERE m.status = 'SEATED' AND u.rid IS NULL))::int AS visits,
      max(m.seated_at) FILTER (WHERE m.status = 'SEATED' AND u.rid IS NULL) AS "lastVisitAt",
      (count(*) FILTER (WHERE m.status = 'NO_SHOW'))::int AS "noShows",
      (count(*) FILTER (WHERE m.status = 'CANCELLED'))::int AS cancelled,
      max(m.starts_at) FILTER (WHERE m.status = 'NO_SHOW') AS "lastNoShowAt"
    FROM mine m LEFT JOIN undone u ON u.rid = m.id GROUP BY m.customer_id`);
  return new Map(rows.map(({ customerId, ...r }) => [customerId, r]));
}

/** `history`: POS_GUEST_HISTORY. Yoksa gelmeme ve engel alanları yanıta hiç girmez. */
export async function guestViews(tx: Tx, s: BranchScope, cards: PosCustomer[], history: boolean) {
  const [stats, links] = await Promise.all([guestStats(tx, s.accountId, cards.map((c) => c.id)), linksOf(tx, s, cards)]);
  return new Map(cards.map((c) => {
    const { visits, lastVisitAt, ...missed } = stats.get(c.id) ?? NONE;
    return [c.id, {
      id: c.id, name: c.name, phone: guestPhone(s, c), note: c.guestNote, visits, lastVisitAt, member: linkView(links.get(c.id)!).member,
      ...(history ? { ...missed, blocked: !!c.blockCipher, block: c.blockCipher ? { note: open(blockKey(s, c.id), c.blockCipher), at: c.blockedAt, byName: c.blockedByName } : null } : {}),
    }] as const;
  }));
}

/** Adisyonlarda müşteri kimliğiyle bulunan adlar. Kimlik satışa ve kampanyaya aittir, burada değişmez. */
const forgetNames = (tx: Tx, where: Prisma.PosTicketWhereInput) => tx.posTicket.updateMany({ where, data: { customerName: null, customerLabel: null } });

/**
 * Kişisel veriyi rezervasyonlardan siler: ad, not ve kart bağı gider; gün, kişi sayısı ve sonuç
 * kalır. Rezervasyonun şimdiye dek açtığı ya da bağlandığı her adisyondan da ad silinir.
 */
async function anonymizeReservations(tx: Tx, accountId: string, customerIds: string[]) {
  if (!customerIds.length) return;
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_tickets t SET customer_name = NULL, customer_label = NULL
    FROM ${idList(customerIds)} JOIN pos_reservations r ON r.customer_id = w.id JOIN pos_reservation_tickets l ON l.reservation_id = r.id
    WHERE t.id = l.ticket_id AND t.account_id = ${accountId}::uuid`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_reservations r SET name = ${ERASED}, note = NULL, close_reason = NULL, customer_id = NULL, version = r.version + 1, updated_at = now() FROM ${idList(customerIds)}
    WHERE r.customer_id = w.id AND r.account_id = ${accountId}::uuid`);
}

/**
 * Üye silinince (KVKK) aynı kişinin misafir bilgisi de silinir: rezervasyon ve adisyondaki adı, misafir notu, engel notu.
 * Saati geçmemiş rezervasyonları iptal edilir; adsız kayıt masa tutmasın.
 */
export async function forgetMemberGuest(tx: Tx, actor: { accountId: string; userId: string; name: string }, m: { id: string; businessId: string; code: string; phoneHash: string | null }) {
  const { accountId } = actor;
  const cards = await tx.posCustomer.findMany({ where: { accountId, branch: { businessId: m.businessId }, OR: [{ memberId: m.id }, ...(m.phoneHash ? [{ phoneHash: m.phoneHash }] : [])] }, select: { id: true } });
  const ids = cards.map((c) => c.id);
  if (ids.length) {
    // Aynı anda alınan rezervasyon ya bizden önce yazılmıştır ve aşağıda bulunur ya da bizi bekler.
    await tx.$queryRaw(Prisma.sql`SELECT c.id FROM ${idList(ids)} JOIN pos_customers c ON c.id = w.id WHERE c.account_id = ${accountId}::uuid ORDER BY c.id FOR UPDATE OF c`);
    const now = new Date();
    const ahead = await tx.posReservation.findMany({ where: { accountId, customerId: { in: ids }, status: { in: ['PENDING', 'WAITING', 'CONFIRMED'] }, endsAt: { gt: now } }, select: { id: true, branchId: true } });
    await anonymizeReservations(tx, accountId, ids);
    if (ahead.length) {
      await tx.posReservation.updateMany({ where: { accountId, id: { in: ahead.map((r) => r.id) } }, data: { status: 'CANCELLED', closedAt: now, closedByName: actor.name, closeReason: MEMBER_ERASED } });
      await auditMany(tx, actor, ahead.map((r) => ({ action: 'pos.reservation_closed' as const, entityType: 'PosReservation', entityId: r.id, meta: { branchId: r.branchId } })));
    }
    await tx.posCustomer.updateMany({ where: { id: { in: ids } }, data: { guestNote: null, blockCipher: null, blockedAt: null, blockedByName: null } });
  }
  const branches = await tx.branch.findMany({ where: { businessId: m.businessId }, select: { id: true } });
  const where = { branchId: { in: branches.map((b) => b.id) }, customerRef: { in: [`c:${m.code}`, ...(m.phoneHash ? [`p:${m.phoneHash}`] : [])] } };
  await forgetNames(tx, where);
  // Kimlik kalsaydı iade gibi sonraki bir kayıt onu satışa geri yazardı. Açık adisyonun hesabı ona bağlıdır, dokunulmaz.
  await tx.posTicket.updateMany({ where: { ...where, status: { not: 'OPEN' } }, data: { customerRef: null } });
}

/** Misafirin kendi telefonu ve aynı telefonlu üyeliğinin kart kodu. Karta elle bağlanan başka telefonlu üye başka kişidir. */
export async function guestRefs(tx: Tx, s: BranchScope, c: Pick<PosCustomer, 'phoneHash'>) {
  const member = await tx.loyaltyMember.findFirst({ where: { businessId: s.businessId, phoneHash: c.phoneHash, deletedAt: null }, select: { code: true } });
  return { member: !!member, refs: ['p:' + c.phoneHash, ...(member ? ['c:' + member.code] : [])] };
}

/** Kartın kendisi: adresler kartla gider, paket siparişleri ve satışlar tutarlarıyla kalır. */
export async function eraseGuest(tx: Tx, s: BranchScope, c: PosCustomer) {
  const { member, refs } = await guestRefs(tx, s, c);
  await anonymizeReservations(tx, s.accountId, [c.id]);
  await forgetNames(tx, { branchId: s.branchId, customerRef: { in: refs } });
  await tx.posDelivery.updateMany({ where: { branchId: s.branchId, customerId: c.id }, data: { customerId: null, addressId: null, note: '' } });
  // Aynı telefonlu üye varsa fişler üyeliğe aittir; üye silinince onlar da kopar.
  if (!member) {
    const customerRef = refs[0];
    await tx.posTicket.updateMany({ where: { branchId: s.branchId, customerRef }, data: { customerRef: null } });
    await tx.sale.updateMany({ where: { branchId: s.branchId, customerRef }, data: { customerRef: null } });
  }
  await tx.posCustomer.delete({ where: { id: c.id } });
}
