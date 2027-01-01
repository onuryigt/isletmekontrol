/**
 * Misafir kartı: şubenin müşteri kartının (`pos_customers`, telefonla tanınır) rezervasyon yüzü.
 * İkinci bir müşteri defteri yoktur; ad, telefon, üye bağı ve sipariş geçmişi müşteri kartındadır.
 *
 * Gelmeme sayısı ve engel yalnız POS_GUEST_HISTORY izni olana döner. İzni olmayanın yanıtında bu
 * alanlar hiç yoktur ve engelli misafire rezervasyon alırken fark göremez.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type LoyaltyMember, Prisma, type PosCustomer } from '@prisma/client';
import { auditMany } from '../../audit/audit';
import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { heldAt, inTrace, memberTraces, pointsOn, ticketWrites, type Trace, traceList } from '../../loyalty/member-traces';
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
export const guestBlock = (s: Scope, c: Pick<PosCustomer, 'id' | 'blockCipher'>) => (c.blockCipher ? open(blockKey(s, c.id), c.blockCipher) : null);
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
      ...(history ? { ...missed, blocked: !!c.blockCipher, block: c.blockCipher ? { note: guestBlock(s, c), at: c.blockedAt, byName: c.blockedByName } : null } : {}),
    }] as const;
  }));
}

/** İzi silinen kişi. Kartı ve kimlikleri, numaranın onda durduğu süreyle sınırlıdır. */
interface Person {
  accountId: string;
  businessId: string;
  /** Silinen üye; misafir kartı silinirken boş. */
  memberId?: string;
  branchIds: string[];
  /** Müşteri kartları: `ref` kartın kimliğidir. */
  cards: Trace[];
  traces: Trace[];
  /** Kayıtlı adları; adisyondaki aynı ad onundur. */
  names: string[];
  masks: string[];
}

interface Trail {
  reservations: string[];
  /** Kişinin adı ya da kimliği yazılı adisyonlar. */
  named: string[];
  /** Bunlardan kimliği de kişinin olanlar: ötekinde numaranın yeni sahibinin puanı durur, kimlik onundur. */
  own: string[];
  sales: string[];
}

async function ownTickets(tx: Tx, p: Person) {
  return tx.$queryRaw<{ id: string; own: boolean }[]>(Prisma.sql`
    SELECT t.id, bool_or(NOT points.other) AS own FROM ${traceList(p.traces)} JOIN pos_tickets t ON t.customer_ref = w.ref, ${ticketWrites}, ${pointsOn(p.memberId, Prisma.sql`t.sale_id`)}
      WHERE t.account_id = ${p.accountId}::uuid AND t.branch_id = ANY(${p.branchIds}::uuid[])
        AND ((${inTrace(Prisma.sql`written.sure`, Prisma.sql`written.latest`)}) OR (points.mine AND NOT points.other))
      GROUP BY t.id`);
}

/** Kişinin kimliği hâlâ yazılı satışlar. Adisyonun satışı ve iade fişi adisyonuyla, dışarıdan gelen satış kendi saatleriyle ölçülür. */
async function ownSales(tx: Tx, p: Person) {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT DISTINCT s.id FROM ${traceList(p.traces)} JOIN sales s ON s.customer_ref = w.ref
      LEFT JOIN pos_tickets o ON o.sale_id = s.id LEFT JOIN pos_refunds r ON r.sale_id = s.id
      LEFT JOIN pos_tickets t ON t.id = coalesce(o.id, r.ticket_id) AND t.customer_ref = s.customer_ref, ${ticketWrites}, ${pointsOn(p.memberId, Prisma.sql`s.id, t.sale_id`)}
      WHERE s.business_id = ${p.businessId}::uuid AND s.branch_id = ANY(${p.branchIds}::uuid[]) AND NOT points.other
        AND (points.mine OR (${inTrace(Prisma.sql`coalesce(written.sure, s.opened_at, s.sold_at)`, Prisma.sql`coalesce(written.latest, s.sold_at)`)}))`);
  return rows.map((r) => r.id);
}

/**
 * Kişinin rezervasyonlarını, adisyonlarını, sonra satışlarını kilitler; hepsi kimlik sırasıyla. Silme yolunun kilit sırası:
 * kart → rezervasyon → adisyon → satış → puan hareketi → kiosk girişi → üye → kullanım kodu. Oturtma rezervasyondan
 * adisyona, kasa adisyondan satışa ve üyeye, içe aktarılan satış da satıştan üyeye ilerler; hiçbiri geriye dönmez.
 * Adisyonu kilitlenmemiş satışa dokunulmaz: adisyonu tutan kasa onu yazıp üyeyi bekleyebilir.
 */
async function lockTrail(tx: Tx, p: Person): Promise<Trail> {
  const reservations = (await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id FROM ${traceList(p.cards)} JOIN pos_reservations r ON r.customer_id = w.ref::uuid AND ${inTrace(Prisma.sql`coalesce(r.customer_set_at, r.created_at)`,
      // Kartının ne zaman yazıldığı bilinmeyen eski kayıt: son değişikliği de sürenin içindeyse onundur.
      Prisma.sql`coalesce(r.customer_set_at, CASE WHEN r.version > 1 THEN r.updated_at END, r.created_at)`)}
    WHERE r.account_id = ${p.accountId}::uuid ORDER BY r.id FOR UPDATE OF r`)).map((r) => r.id);
  const tickets = await ownTickets(tx, p), seenSales = await ownSales(tx, p);
  const locked = new Set((await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT t.id FROM pos_tickets t WHERE t.account_id = ${p.accountId}::uuid AND t.id IN (
      SELECT l.ticket_id FROM ${idList(reservations)} JOIN pos_reservation_tickets l ON l.reservation_id = w.id
      UNION SELECT w.id FROM ${idList(tickets.map((t) => t.id))}
      UNION SELECT o.id FROM ${idList(seenSales)} JOIN pos_tickets o ON o.sale_id = w.id
      UNION SELECT f.ticket_id FROM ${idList(seenSales)} JOIN pos_refunds f ON f.sale_id = w.id)
    ORDER BY t.id FOR UPDATE`)).map((r) => r.id));
  const sales = await tx.$queryRaw<{ id: string; ticketId: string | null }[]>(Prisma.sql`
    SELECT DISTINCT s.id, coalesce(t.id, f.ticket_id) AS "ticketId" FROM ${idList(await ownSales(tx, p))} JOIN sales s ON s.id = w.id LEFT JOIN pos_tickets t ON t.sale_id = s.id LEFT JOIN pos_refunds f ON f.sale_id = s.id`);
  const free = sales.filter((s) => !s.ticketId || locked.has(s.ticketId)).map((s) => s.id);
  await tx.$queryRaw(Prisma.sql`SELECT s.id FROM ${idList(free)} JOIN sales s ON s.id = w.id ORDER BY s.id FOR NO KEY UPDATE OF s`);
  // Kilitten sonra yeniden okunur: o sırada seçilen müşteri ve yazılan puan sayılsın.
  const held = (await ownTickets(tx, p)).filter((t) => locked.has(t.id));
  return { reservations, named: held.map((t) => t.id), own: held.filter((t) => t.own).map((t) => t.id), sales: free };
}

/**
 * Kişisel veriyi rezervasyonlardan ve adisyonlardan siler: ad, not ve kart bağı gider; gün, kişi sayısı ve
 * sonuç kalır. Adisyonda başka misafirin adı ve etiketi durabilir, onlara dokunulmaz. `lockTrail` altında çağrılır.
 */
async function anonymize(tx: Tx, p: Person, { reservations, named }: Trail) {
  // Kişinin kimliğini taşıyan adisyonun etiketi onundur. Ad, başka misafirin rezervasyonundan geldiyse kalır.
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_tickets t SET customer_label = NULL, customer_name = CASE WHEN t.customer_name <> ALL(${p.names}::text[]) AND EXISTS (
      SELECT 1 FROM pos_reservation_tickets l JOIN pos_reservations r ON r.id = l.reservation_id
      WHERE l.ticket_id = t.id AND r.name = t.customer_name AND r.id <> ALL(${reservations}::uuid[])) THEN t.customer_name END
    FROM ${idList(named)} WHERE t.id = w.id`);
  if (!reservations.length) return;
  const linked = Prisma.sql`FROM ${idList(reservations)} JOIN pos_reservations r ON r.id = w.id JOIN pos_reservation_tickets l ON l.reservation_id = r.id
    WHERE t.id = l.ticket_id AND t.account_id = ${p.accountId}::uuid`;
  // Müşterisi seçilmemiş adisyonu bu rezervasyon açtıysa ad, sonradan düzeltilmiş olsa da misafirindir.
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_tickets t SET customer_name = NULL ${linked} AND (t.customer_name = r.name OR (t.customer_ref IS NULL AND EXISTS (
      SELECT 1 FROM pos_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'OPEN' AND e.payload->>'reservationId' = r.id::text)))`);
  // Kartı başka telefonlu üyeye bağlı misafirde adisyonun kimliği üyenin, etiketteki telefon misafirindir. Kimlik kişinin
  // numarasıysa kime ait olduğuna yukarıda karar verildi: numaranın yeni sahibinin etiketi kalır.
  if (p.masks.length) await tx.$executeRaw(Prisma.sql`UPDATE pos_tickets t SET customer_label = NULL ${linked} AND (t.customer_ref IS NULL OR t.customer_ref <> ALL(${p.traces.map((x) => x.ref)}::text[])) AND EXISTS (SELECT 1 FROM unnest(${p.masks}::text[]) k WHERE right(t.customer_label, length(k)) = k)`);
  await tx.$executeRaw(Prisma.sql`
    UPDATE pos_reservations r SET name = ${ERASED}, note = NULL, review_comment = NULL, preorder = NULL, close_reason = NULL, customer_id = NULL, version = r.version + 1, updated_at = now() FROM ${idList(reservations)}
    WHERE r.id = w.id AND r.account_id = ${p.accountId}::uuid`);
  await tx.posReservationMail.deleteMany({ where: { accountId: p.accountId, reservationId: { in: reservations } } });
}

/**
 * Adisyon ve satıştaki kimlik boşalır; adisyona işaret konur. Kimlik kalsaydı iade gibi sonraki bir kayıt onu satışa
 * geri yazardı. Açık adisyonun kampanyası kimliğe bağlıdır: orada kapanışa kadar durur, satışa hiç yazılmaz
 * (tickets.service `commit`). İşaret kapanan adisyonda da kalır: yeniden açılırsa uygulanmış kampanyası düşmez.
 */
async function dropRefs(tx: Tx, { own, sales }: Pick<Trail, 'own' | 'sales'>) {
  await tx.$executeRaw(Prisma.sql`UPDATE pos_tickets t SET customer_erased_at = now(), updated_at = now(), customer_ref = CASE WHEN t.status = 'OPEN' THEN t.customer_ref END FROM ${idList(own)} WHERE t.id = w.id`);
  await tx.$executeRaw(Prisma.sql`UPDATE sales s SET customer_ref = NULL, updated_at = now() FROM ${idList(sales)} WHERE s.id = w.id`);
}

/**
 * Üye silinince (KVKK) aynı kişinin misafir bilgisi de silinir: rezervasyon ve adisyondaki adı, misafir notu, engel notu,
 * satıştaki kimliği. Saati geçmemiş rezervasyonları iptal edilir; adsız kayıt masa tutmasın. Aynı kişi, aynı telefondur
 * (eski telefonu dahil): üyeye elle bağlanmış başka telefonlu kart başka kişinindir, yalnız bağı kopar.
 *
 * Dönen işlev, üye satırı kilitlendikten sonra çağrılır: o arada başka adisyona, satışa ya da yeni karta yazılmış iz var mı.
 */
export async function forgetMemberGuest(tx: Tx, actor: { accountId: string; userId: string; name: string }, m: LoyaltyMember): Promise<() => Promise<boolean>> {
  const { accountId } = actor;
  const traces = await memberTraces(tx, m);
  const window = new Map<string, Trace[]>();
  for (const t of traces) if (t.ref.startsWith('p:')) window.set(t.ref.slice(2), [...(window.get(t.ref.slice(2)) ?? []), t]);
  const find = () => tx.posCustomer.findMany({ where: { accountId, branch: { businessId: m.businessId }, OR: [{ memberId: m.id }, { phoneHash: { in: [...window.keys()] } }] } });
  const cards = await find();
  // Aynı anda alınan rezervasyon ya bizden önce yazılmıştır ve aşağıda bulunur ya da bizi bekler.
  if (cards.length) await tx.$queryRaw(Prisma.sql`SELECT c.id FROM ${idList(cards.map((c) => c.id))} JOIN pos_customers c ON c.id = w.id WHERE c.account_id = ${accountId}::uuid ORDER BY c.id FOR UPDATE OF c`);
  const own = cards.filter((c) => window.has(c.phoneHash));
  const phones = own.map((c) => guestPhone({ accountId, branchId: c.branchId }, c)).filter((x): x is string => !!x);
  const branches = await tx.branch.findMany({ where: { businessId: m.businessId }, select: { id: true } });
  const person: Person = {
    accountId, businessId: m.businessId, memberId: m.id, branchIds: branches.map((b) => b.id), traces,
    cards: own.flatMap((c) => window.get(c.phoneHash)!.map(({ since, until }) => ({ ref: c.id, since, until }))),
    // Numara başkasına geçtiyse karttaki ad onun olabilir.
    names: [m.name, ...own.filter((c) => c.phoneHash === m.phoneHash).map((c) => c.name)], masks: [...new Set(phones.map((x) => maskCustomer(x)!))],
  };
  const trail = await lockTrail(tx, person);
  const now = new Date();
  // Kilitten sonra okunur: o sırada oturtulan misafirin kaydı iptal edilmez.
  const ahead = trail.reservations.length ? await tx.posReservation.findMany({ where: { accountId, id: { in: trail.reservations }, status: { in: AHEAD }, endsAt: { gt: now } }, select: { id: true, branchId: true } }) : [];
  await anonymize(tx, person, trail);
  if (ahead.length) {
    await tx.posReservation.updateMany({ where: { accountId, id: { in: ahead.map((r) => r.id) }, status: { in: AHEAD } }, data: { status: 'CANCELLED', closedAt: now, closedByName: actor.name, closeReason: MEMBER_ERASED } });
    await auditMany(tx, actor, ahead.map((r) => ({ action: 'pos.reservation_closed' as const, entityType: 'PosReservation', entityId: r.id, meta: { branchId: r.branchId } })));
  }
  if (cards.length) await tx.posCustomer.updateMany({ where: { accountId, memberId: m.id }, data: { memberId: null } });
  // Kart numaranındır, not ve engel yazıldığı gün numara kimdeyse onun. Ne zaman yazıldığı bilinmeyen not, numara başka üyede de durduysa kalır.
  for (const c of await tx.posCustomer.findMany({ where: { id: { in: own.map((x) => x.id) } }, select: { id: true, phoneHash: true, guestNoteAt: true, blockedAt: true } })) {
    const his = (at: Date | null) => window.get(c.phoneHash)!.some((x) => heldAt(x, at));
    const data = { ...(his(c.guestNoteAt) ? { guestNote: null, guestNoteAt: null } : {}), ...(his(c.blockedAt) ? { blockCipher: null, blockedAt: null, blockedByName: null } : {}) };
    if (Object.keys(data).length) await tx.posCustomer.update({ where: { id: c.id }, data });
  }
  await dropRefs(tx, trail);
  const done = new Set([...cards.map((c) => c.id), ...trail.named]);
  return async () => [...(await find()).map((c) => c.id), ...(await ownTickets(tx, person)).map((t) => t.id)].some((id) => !done.has(id)) || (await ownSales(tx, person)).length > 0;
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
  const any = { since: null, until: null };
  const person: Person = {
    accountId: s.accountId, businessId: s.businessId, branchIds: [s.branchId], cards: [{ ref: c.id, ...any }],
    traces: refs.map((ref) => ({ ref, ...any })), names: [c.name], masks: phone ? [maskCustomer(phone)!] : [],
  };
  await assertIdle(refs);
  const trail = await lockTrail(tx, person);
  await assertIdle(refs);
  await anonymize(tx, person, trail);
  await tx.posDelivery.updateMany({ where: { branchId: s.branchId, customerId: c.id }, data: { customerId: null, addressId: null, note: '' } });
  // Aynı telefonlu üye varsa fişler üyeliğe aittir; üye silinince onlar da kopar.
  if (!member) await dropRefs(tx, trail);
  await tx.posCustomer.delete({ where: { id: c.id } });
}
