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
import { maskCustomer, phoneRefHash } from '../../sales/customer-ref';
import { cardData, linksOf, linkView } from '../delivery/customer-card';
import { holdTypes } from '../delivery/customer-types';
import { phoneOf } from '../delivery/customers';
import { connectionId, type Scope } from '../delivery/drivers';
import type { BranchScope } from './holds';

/** Telefonu ilk kez gelen misafirin müşteri türü; aynı adla tanımlı tür varsa o seçilir. */
const KIND = 'Bireysel';
export const ERASED = 'Silinmiş misafir';
const MEMBER_ERASED = 'Üyelik silindi';
/** Misafirin daha gelmediği durumlar. */
const AHEAD = ['PENDING', 'WAITING', 'CONFIRMED'];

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

/** İzi silinen kişi: aynı telefonlu kartları, adisyonlarda geçebilecek kimlikleri ve maskeli telefonu. */
interface Person {
  accountId: string;
  branchIds: string[];
  customerIds: string[];
  refs: string[];
  mask: string | null;
}

/**
 * Kişinin rezervasyonlarını, sonra adisyonlarını kilitler; ikisi de kimlik sırasıyla. Silme yolunun kilit sırası:
 * kart → rezervasyon → adisyon → satış → üye → puan hareketi. Oturtma rezervasyondan adisyona, kasa adisyondan
 * satışa ve üyeye, içe aktarılan satış da satıştan üyeye ilerler; hiçbiri geriye dönmez.
 */
async function lockTrail(tx: Tx, p: Person) {
  await tx.$queryRaw(Prisma.sql`SELECT r.id FROM ${idList(p.customerIds)} JOIN pos_reservations r ON r.customer_id = w.id WHERE r.account_id = ${p.accountId}::uuid ORDER BY r.id FOR UPDATE OF r`);
  await tx.$queryRaw(Prisma.sql`
    SELECT t.id FROM pos_tickets t WHERE t.account_id = ${p.accountId}::uuid AND t.id IN (
      SELECT l.ticket_id FROM ${idList(p.customerIds)} JOIN pos_reservations r ON r.customer_id = w.id JOIN pos_reservation_tickets l ON l.reservation_id = r.id
      UNION SELECT o.id FROM pos_tickets o WHERE o.branch_id = ANY(${p.branchIds}::uuid[]) AND o.customer_ref = ANY(${p.refs}::text[]))
    ORDER BY t.id FOR UPDATE`);
}

/**
 * Kişisel veriyi rezervasyonlardan ve adisyonlardan siler: ad, not ve kart bağı gider; gün, kişi sayısı ve
 * sonuç kalır. Rezervasyonun bağlandığı adisyonda başkasının adı ve etiketi durabilir, onlara dokunulmaz.
 * `lockTrail` altında çağrılır.
 */
async function anonymize(tx: Tx, p: Person) {
  await tx.posTicket.updateMany({ where: { branchId: { in: p.branchIds }, customerRef: { in: p.refs } }, data: { customerName: null, customerLabel: null } });
  if (!p.customerIds.length) return;
  const linked = Prisma.sql`FROM ${idList(p.customerIds)} JOIN pos_reservations r ON r.customer_id = w.id JOIN pos_reservation_tickets l ON l.reservation_id = r.id
    WHERE t.id = l.ticket_id AND t.account_id = ${p.accountId}::uuid`;
  // Müşterisi seçilmemiş adisyonu bu rezervasyon açtıysa ad, sonradan düzeltilmiş olsa da misafirindir.
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_tickets t SET customer_name = NULL ${linked} AND (t.customer_name = r.name OR (t.customer_ref IS NULL AND EXISTS (
      SELECT 1 FROM pos_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'OPEN' AND e.payload->>'reservationId' = r.id::text)))`);
  // Kartı başka telefonlu üyeye bağlı misafirde adisyonun kimliği üyenin, etiketteki telefon misafirindir.
  if (p.mask) await tx.$executeRaw(Prisma.sql`UPDATE pos_tickets t SET customer_label = NULL ${linked} AND right(t.customer_label, ${p.mask.length}::int) = ${p.mask}`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_reservations r SET name = ${ERASED}, note = NULL, close_reason = NULL, customer_id = NULL, version = r.version + 1, updated_at = now() FROM ${idList(p.customerIds)}
    WHERE r.customer_id = w.id AND r.account_id = ${p.accountId}::uuid`);
}

/**
 * Üye silinince (KVKK) aynı kişinin misafir bilgisi de silinir: rezervasyon ve adisyondaki adı, misafir notu, engel notu.
 * Saati geçmemiş rezervasyonları iptal edilir; adsız kayıt masa tutmasın. Aynı kişi, aynı telefondur: üyeye elle
 * bağlanmış başka telefonlu kart başka kişinindir, yalnız bağı kopar.
 */
export async function forgetMemberGuest(tx: Tx, actor: { accountId: string; userId: string; name: string }, m: { id: string; businessId: string; code: string; phoneHash: string | null }) {
  const { accountId } = actor;
  const cards = await tx.posCustomer.findMany({ where: { accountId, branch: { businessId: m.businessId }, OR: [{ memberId: m.id }, ...(m.phoneHash ? [{ phoneHash: m.phoneHash }] : [])] } });
  // Aynı anda alınan rezervasyon ya bizden önce yazılmıştır ve aşağıda bulunur ya da bizi bekler.
  if (cards.length) await tx.$queryRaw(Prisma.sql`SELECT c.id FROM ${idList(cards.map((c) => c.id))} JOIN pos_customers c ON c.id = w.id WHERE c.account_id = ${accountId}::uuid ORDER BY c.id FOR UPDATE OF c`);
  const own = cards.filter((c) => c.phoneHash === m.phoneHash);
  const ids = own.map((c) => c.id);
  const phone = own.map((c) => guestPhone({ accountId, branchId: c.branchId }, c)).find((x) => !!x);
  const branches = await tx.branch.findMany({ where: { businessId: m.businessId }, select: { id: true } });
  const person: Person = { accountId, branchIds: branches.map((b) => b.id), customerIds: ids, refs: [`c:${m.code}`, ...(m.phoneHash ? [`p:${m.phoneHash}`] : [])], mask: phone ? maskCustomer(phone) : null };
  await lockTrail(tx, person);
  const now = new Date();
  // Kilitten sonra okunur: o sırada oturtulan misafirin kaydı iptal edilmez.
  const ahead = ids.length ? await tx.posReservation.findMany({ where: { accountId, customerId: { in: ids }, status: { in: AHEAD }, endsAt: { gt: now } }, select: { id: true, branchId: true } }) : [];
  await anonymize(tx, person);
  if (ahead.length) {
    await tx.posReservation.updateMany({ where: { accountId, id: { in: ahead.map((r) => r.id) }, status: { in: AHEAD } }, data: { status: 'CANCELLED', closedAt: now, closedByName: actor.name, closeReason: MEMBER_ERASED } });
    await auditMany(tx, actor, ahead.map((r) => ({ action: 'pos.reservation_closed' as const, entityType: 'PosReservation', entityId: r.id, meta: { branchId: r.branchId } })));
  }
  if (cards.length) await tx.posCustomer.updateMany({ where: { accountId, memberId: m.id }, data: { memberId: null } });
  if (ids.length) await tx.posCustomer.updateMany({ where: { id: { in: ids } }, data: { guestNote: null, blockCipher: null, blockedAt: null, blockedByName: null } });
  const where = { branchId: { in: person.branchIds }, customerRef: { in: person.refs } };
  // Kimlik kalsaydı iade gibi sonraki bir kayıt onu satışa geri yazardı. Açık adisyonun kampanyası kimliğe bağlıdır:
  // orada işaret konur, satışa hiç yazılmaz ve kapanınca boşalır (tickets.service `commit`).
  await tx.posTicket.updateMany({ where: { ...where, status: 'OPEN' }, data: { customerErasedAt: now } });
  await tx.posTicket.updateMany({ where: { ...where, status: { not: 'OPEN' } }, data: { customerRef: null } });
}

/** Misafirin kendi telefonu ve aynı telefonlu üyeliğinin kart kodu. Karta elle bağlanan başka telefonlu üye başka kişidir. */
export async function guestRefs(tx: Tx, s: BranchScope, c: Pick<PosCustomer, 'phoneHash'>) {
  const member = await tx.loyaltyMember.findFirst({ where: { businessId: s.businessId, phoneHash: c.phoneHash, deletedAt: null }, select: { code: true } });
  return { member: !!member, refs: ['p:' + c.phoneHash, ...(member ? ['c:' + member.code] : [])] };
}

/**
 * Kartın kendisi: adresler kartla gider, paket siparişleri ve satışlar tutarlarıyla kalır. Kart satırı kilitliyken
 * çağrılır; `assertIdle` kilitlerden sonra yeniden bakar, o sırada oturtulan misafir silinmesin.
 */
export async function eraseGuest(tx: Tx, s: BranchScope, c: PosCustomer, assertIdle: (refs: string[]) => Promise<void>) {
  const { member, refs } = await guestRefs(tx, s, c);
  const phone = guestPhone(s, c);
  const person: Person = { accountId: s.accountId, branchIds: [s.branchId], customerIds: [c.id], refs, mask: phone && maskCustomer(phone) };
  await assertIdle(refs);
  await lockTrail(tx, person);
  await assertIdle(refs);
  await anonymize(tx, person);
  await tx.posDelivery.updateMany({ where: { branchId: s.branchId, customerId: c.id }, data: { customerId: null, addressId: null, note: '' } });
  // Aynı telefonlu üye varsa fişler üyeliğe aittir; üye silinince onlar da kopar.
  if (!member) {
    const customerRef = refs[0];
    await tx.posTicket.updateMany({ where: { branchId: s.branchId, customerRef }, data: { customerRef: null } });
    await tx.sale.updateMany({ where: { branchId: s.branchId, customerRef }, data: { customerRef: null } });
  }
  await tx.posCustomer.delete({ where: { id: c.id } });
}
