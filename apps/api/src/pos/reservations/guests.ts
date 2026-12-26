/**
 * Misafir kartı: şubenin müşteri kartının (`pos_customers`, telefonla tanınır) rezervasyon yüzü.
 * İkinci bir müşteri defteri yoktur; ad, telefon, üye bağı ve sipariş geçmişi müşteri kartındadır.
 *
 * Gelmeme sayısı ve engel yalnız POS_GUEST_HISTORY izni olana döner. İzni olmayanın yanıtında bu
 * alanlar hiç yoktur ve engelli misafire rezervasyon alırken fark göremez.
 */
import { randomUUID } from 'node:crypto';
import { Prisma, type PosCustomer } from '@prisma/client';
import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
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

const blockKey = (s: Scope, id: string) => connectionId(s, id) + ':block';
export const sealBlock = (s: Scope, id: string, note: string) => sealConnectionSecret(blockKey(s, id), note);
/** Açılamayan kayıt (anahtar değişmiş) listeyi düşürmez. */
function open(key: string, cipher: string): string | null {
  try { return openConnectionSecret<string>(key, cipher); } catch { return null; }
}
export const guestPhone = (s: Scope, c: Pick<PosCustomer, 'id' | 'phoneCipher'>) => open(connectionId(s, c.id), c.phoneCipher);

export const guestByPhone = (tx: Tx, s: BranchScope, raw: string) => tx.posCustomer.findFirst({ where: { branchId: s.branchId, phoneHash: phoneRefHash(phoneOf(raw)) } });

/** Telefonun kartı; yoksa açılır. Kayıtlı ad değişmez: rezervasyonun kendi adı vardır. */
export async function resolveGuest(tx: Tx, s: BranchScope, raw: string, name: string): Promise<PosCustomer> {
  const known = await guestByPhone(tx, s, raw);
  if (known) return known;
  const phone = phoneOf(raw), phoneHash = phoneRefHash(phone), id = randomUUID();
  await holdTypes(tx, s.businessId);
  const data = await cardData(tx, s, { kind: KIND }, null, id, false);
  // Aynı yeni telefon iki rezervasyonla aynı anda gelirse ikisi de ilk karta bağlanır.
  await tx.posCustomer.createMany({ skipDuplicates: true, data: [{ ...data, id, accountId: s.accountId, branchId: s.branchId, name, phoneHash, phoneCipher: sealConnectionSecret(connectionId(s, id), phone) } as Prisma.PosCustomerCreateManyInput] });
  return tx.posCustomer.findFirstOrThrow({ where: { branchId: s.branchId, phoneHash } });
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

/**
 * Kişisel veriyi rezervasyonlardan siler: ad, not ve kart bağı gider; gün, kişi sayısı ve sonuç
 * kalır. Rezervasyondan adisyona yazılmış ad da silinir.
 */
async function anonymizeReservations(tx: Tx, accountId: string, customerIds: string[]) {
  if (!customerIds.length) return;
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_tickets t SET customer_name = NULL, customer_label = NULL FROM ${idList(customerIds)} JOIN pos_reservations r ON r.customer_id = w.id
    WHERE t.id = r.ticket_id AND t.account_id = ${accountId}::uuid`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_reservations r SET name = ${ERASED}, note = NULL, close_reason = NULL, customer_id = NULL, version = r.version + 1, updated_at = now() FROM ${idList(customerIds)}
    WHERE r.customer_id = w.id AND r.account_id = ${accountId}::uuid`);
}

/** Üye silinince (KVKK) aynı kişinin misafir bilgisi de silinir: rezervasyon adları, misafir notu ve engel notu. */
export async function forgetMemberGuest(tx: Tx, m: { id: string; accountId: string; businessId: string; phoneHash: string | null }) {
  const cards = await tx.posCustomer.findMany({ where: { accountId: m.accountId, branch: { businessId: m.businessId }, OR: [{ memberId: m.id }, ...(m.phoneHash ? [{ phoneHash: m.phoneHash }] : [])] }, select: { id: true } });
  const ids = cards.map((c) => c.id);
  await anonymizeReservations(tx, m.accountId, ids);
  if (ids.length) await tx.posCustomer.updateMany({ where: { id: { in: ids } }, data: { guestNote: null, blockCipher: null, blockedAt: null, blockedByName: null } });
}

/** Kartın kendisi: adresler kartla gider, paket siparişleri ve satışlar tutarlarıyla kalır. */
export async function eraseGuest(tx: Tx, s: BranchScope, c: PosCustomer) {
  await anonymizeReservations(tx, s.accountId, [c.id]);
  await tx.posDelivery.updateMany({ where: { branchId: s.branchId, customerId: c.id }, data: { customerId: null, addressId: null, note: '' } });
  // Aynı telefonlu üye varsa fişler üyeliğe aittir; üye silinince onlar da kopar.
  if (!(await tx.loyaltyMember.count({ where: { businessId: s.businessId, phoneHash: c.phoneHash, deletedAt: null } }))) {
    const customerRef = 'p:' + c.phoneHash;
    await tx.posTicket.updateMany({ where: { branchId: s.branchId, customerRef, status: { not: 'OPEN' } }, data: { customerRef: null, customerLabel: null } });
    await tx.sale.updateMany({ where: { branchId: s.branchId, customerRef }, data: { customerRef: null } });
  }
  await tx.posCustomer.delete({ where: { id: c.id } });
}
