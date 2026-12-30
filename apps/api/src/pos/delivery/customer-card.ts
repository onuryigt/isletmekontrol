/**
 * Müşteri kartı (docs/sozlesme/musteri-karti.md): tür, fatura bilgisi, bağlı
 * cari ve üye, sipariş geçmişi. Kart şubenindir; cari, üye ve tür işletmenindir.
 *
 * Fatura bilgisi yalnız şifreli durur. Ad, telefon ve vergi bilgisi günlüğe,
 * denetim izine ve hata iletisine yazılmaz.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, type PosCustomer } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit, type AuditActor } from '../../audit/audit';
import { holdMember } from '../../loyalty/loyalty-pool';
import type { Tx } from '../../db/prisma.service';
import { foldTr } from '../../db/tr-search';
import { tmsg } from '../../i18n/msg';
import { isModuleEnabled } from '../../modules/module-state';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { normalizeMobile, phoneRefHash } from '../../sales/customer-ref';
import { type CostState, noCostInfo, productCosts } from '../../sales/product-cost';
import { ITEM_BASE, ITEM_REVENUE, loadCostParts, signed } from '../../sales/product-cost-data';
import { seesCost } from '../../stock/cost-access';
import { validateTaxId } from '../tax-id';
import type { CardFields, CustomerTaxDto, UpdateCustomerDto } from './delivery.dto';
import { connectionId, type Scope } from './drivers';
import { holdTypes } from './customer-types';
import { settings } from './settings';

export type CardScope = Scope & { businessId: string };
type Row = Pick<PosCustomer, 'id' | 'kind' | 'typeId' | 'phoneHash' | 'detailsCipher'>;
const taxKey = (s: Scope, id: string) => connectionId(s, id) + ':tax';
const detailsKey = (s: Scope, id: string) => connectionId(s, id) + ':details';

const clean = (v: string) => v.trim().replace(/\s+/g, ' ');
const optional = (v?: string) => (v && clean(v)) || undefined;

/** Eksik ya da bozuk fatura bilgisi kaydedilmez; numara iletiye yazılmaz. */
export function taxOf(dto: CustomerTaxDto) {
  const parsed = validateTaxId(dto.taxId);
  if (!parsed.ok) throw new BadRequestException({ statusCode: 400, code: 'TAX_ID_INVALID', message: parsed.message });
  const title = optional(dto.title), firstName = optional(dto.firstName), lastName = optional(dto.lastName);
  if (parsed.kind === 'VKN' ? !title : !firstName || !lastName) {
    throw new BadRequestException({ statusCode: 400, code: 'BUYER_NAME', message: parsed.kind === 'VKN' ? tmsg('Şirket unvanını girin.') : tmsg('Ad ve soyadı ayrı ayrı girin.') });
  }
  return { taxId: parsed.value, kind: parsed.kind, ...(parsed.kind === 'VKN' ? { title } : { firstName, lastName }),
    taxOffice: optional(dto.taxOffice), city: optional(dto.city), district: optional(dto.district), address: optional(dto.address), email: optional(dto.email) };
}
export type CustomerTax = ReturnType<typeof taxOf>;
export const readTax = (s: Scope, c: Pick<PosCustomer, 'id' | 'taxCipher'>) => (c.taxCipher ? openConnectionSecret<CustomerTax>(taxKey(s, c.id), c.taxCipher) : null);

/** Kartın ek bilgileri; hepsi kişisel veridir, yalnız şifreli durur. */
export const DETAILS = ['email', 'gender', 'extra', 'taxes'] as const;
type Details = { email: string | null; gender: string | null; extra: { label: string; value: string }[]; taxes: ({ label: string } & CustomerTax)[] };
export function readDetails(s: Scope, c: Pick<PosCustomer, 'id' | 'detailsCipher'>): Details {
  return { email: null, gender: null, extra: [], taxes: [], ...(c.detailsCipher ? openConnectionSecret<Partial<Details>>(detailsKey(s, c.id), c.detailsCipher) : {}) };
}
/** Gönderilmeyen bilgi kayıtlı değeriyle kalır; hiçbiri kalmadıysa sütun boşalır. */
function sealDetails(s: Scope, id: string, known: Row | null, dto: CardFields) {
  const now = known ? readDetails(s, known) : { email: null, gender: null, extra: [], taxes: [] };
  const extra = dto.extra === undefined ? now.extra : (dto.extra ?? []).map(x => ({ label: clean(x.label), value: clean(x.value) }));
  if (new Set(extra.map(x => foldTr(x.label))).size < extra.length) {
    throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_EXTRA_REPEATED', message: tmsg('Aynı ek alan iki kez yazılmış.') });
  }
  const taxes = dto.taxes === undefined ? now.taxes : (dto.taxes ?? []).map(x => ({ label: clean(x.label), ...taxOf(x) }));
  if (new Set(taxes.map(x => foldTr(x.label))).size < taxes.length) {
    throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_TAX_REPEATED', message: tmsg('Aynı adlı iki fatura kaydı var.') });
  }
  const next: Details = { email: dto.email === undefined ? now.email : dto.email, gender: dto.gender === undefined ? now.gender : dto.gender, extra, taxes };
  return next.email || next.gender || extra.length || taxes.length ? sealConnectionSecret(detailsKey(s, id), next) : null;
}

const PARTY = { id: true, name: true, taxId: true, taxOffice: true, city: true } as const;
const MEMBER = { id: true, name: true, code: true, phoneHash: true } as const;
/** Arşive alınan ya da müşteri olmaktan çıkan cari, silinen üye karttan okunmaz. */
const partyWhere = (s: CardScope) => ({ accountId: s.accountId, businessId: s.businessId, archivedAt: null, OR: [{ isCustomer: true }, { posAccount: true }] });
const memberWhere = (s: CardScope) => ({ accountId: s.accountId, businessId: s.businessId, deletedAt: null, archivedAt: null });

/** Kartların geçerli cari ve üyeleri. Bağ elle kurulmadıysa aynı telefonlu üye kendiliğinden bulunur. */
export async function linksOf(tx: Tx, s: CardScope, rows: Pick<PosCustomer, 'id' | 'partyId' | 'memberId' | 'phoneHash'>[]) {
  const partyIds = rows.flatMap(r => r.partyId ?? []);
  const parties = partyIds.length ? await tx.ledgerParty.findMany({ where: { ...partyWhere(s), id: { in: partyIds } }, select: PARTY }) : [];
  const members = rows.length ? await tx.loyaltyMember.findMany({
    where: { ...memberWhere(s), OR: [{ id: { in: rows.flatMap(r => r.memberId ?? []) } }, { phoneHash: { in: rows.map(r => r.phoneHash) } }] }, select: MEMBER,
  }) : [];
  return new Map(rows.map(r => [r.id, {
    party: parties.find(p => p.id === r.partyId) ?? null,
    member: members.find(m => m.id === r.memberId) ?? members.find(m => m.phoneHash === r.phoneHash) ?? null,
  }]));
}
type Links = NonNullable<ReturnType<Awaited<ReturnType<typeof linksOf>>['get']>>;

export const linkView = ({ party, member }: Links) => ({
  party: party && { id: party.id, name: party.name }, member: member && { id: member.id, name: member.name, code: member.code },
});

/** Müşterinin adisyonlarda geçebilecek kimlikleri: kendi telefonu, üyesinin telefonu ve kart kodu. */
export const refsOf = (c: Pick<PosCustomer, 'phoneHash'>, member: Links['member']) =>
  [...new Set(['p:' + c.phoneHash, ...(member ? ['c:' + member.code, ...(member.phoneHash ? ['p:' + member.phoneHash] : [])] : [])])];

/** Yeni siparişe kendiliğinden gelenler. Puan üyenin telefonuna yazılır; kart kodu kart okutulmuş sayılacağı için kullanılmaz. */
export async function orderLinks(tx: Tx, s: CardScope, c: PosCustomer) {
  const read = async () => (await linksOf(tx, s, [c])).get(c.id)!;
  let links = await read();
  // Üye, siparişi yazılana dek silinemez; silmeyi beklediysek bağ yeniden okunur.
  for (let held = ''; links.member && links.member.id !== held; links = await read()) {
    held = links.member.id;
    await holdMember(tx, s.businessId, { id: held });
  }
  return { partyId: links.party?.id ?? null, customerRef: 'p:' + (links.member?.phoneHash ?? c.phoneHash),
    view: { id: c.id, typeId: c.typeId, kind: c.kind, ...linkView(links), hasTax: !!(c.taxCipher || links.party?.taxId) } };
}

/** Faturaya hazır alıcı: karttaki fatura bilgisi, yoksa bağlı carinin vergi bilgisi. */
function billing(s: Scope, c: PosCustomer, party: Links['party']) {
  const tax = readTax(s, c);
  return tax ? { source: 'CUSTOMER' as const, ...tax } : partyBilling(party);
}
function partyBilling(party: Links['party']) {
  const parsed = party?.taxId ? validateTaxId(party.taxId) : null;
  if (!party || !parsed?.ok) return null;
  const [lastName, ...rest] = party.name.trim().split(/\s+/).reverse();
  return { source: 'PARTY' as const, taxId: parsed.value, kind: parsed.kind,
    ...(parsed.kind === 'VKN' ? { title: party.name } : { firstName: rest.reverse().join(' ') || undefined, lastName }),
    taxOffice: party.taxOffice ?? undefined, city: party.city ?? undefined };
}

/** Adisyonun müşterisi: paket siparişinde seçilen kart, yoksa adisyona yazılan telefon ya da üye. */
export async function ticketCustomer(tx: Tx, s: CardScope, ticketId: string) {
  const ticket = await tx.posTicket.findFirst({ where: { id: ticketId, branchId: s.branchId }, select: { customerRef: true, customerErasedAt: true } });
  // Silinmiş müşterinin kimliği numaranın sonraki sahibinin kartını getirmez.
  if (!ticket || ticket.customerErasedAt) return null;
  const delivery = await tx.posDelivery.findFirst({ where: { branchId: s.branchId, ticketId }, select: { customerId: true } });
  return findCustomer(tx, s, ticket.customerRef, delivery?.customerId);
}

/** `customerId`: siparişte seçilen kart; adisyonun müşterisi sonradan değiştiyse geçmez. */
export async function findCustomer(tx: Tx, s: CardScope, ref: string | null | undefined, customerId?: string | null): Promise<PosCustomer | null> {
  if (!ref) return null;
  const at = { accountId: s.accountId, branchId: s.branchId };
  if (customerId) {
    const c = await tx.posCustomer.findFirst({ where: { ...at, id: customerId } });
    if (c && refsOf(c, (await linksOf(tx, s, [c])).get(c.id)!.member).includes(ref)) return c;
  }
  const value = ref.slice(2);
  if (ref.startsWith('p:')) {
    const own = await tx.posCustomer.findFirst({ where: { ...at, phoneHash: value } });
    if (own) return own;
  }
  const member = await tx.loyaltyMember.findFirst({ where: { ...memberWhere(s), ...(ref.startsWith('p:') ? { phoneHash: value } : { code: value }) }, select: MEMBER });
  return member && memberCard(tx, s, member);
}

/** Üyenin kartı: telefonu üyeninkiyle aynı olan; yoksa üyeye bağlı tek kart. İki karttan hangisinin geldiği bilinemez. */
async function memberCard(tx: Tx, s: CardScope, member: NonNullable<Links['member']>): Promise<PosCustomer | null> {
  const at = { accountId: s.accountId, branchId: s.branchId };
  const own = member.phoneHash ? await tx.posCustomer.findFirst({ where: { ...at, phoneHash: member.phoneHash } }) : null;
  if (own) return own;
  const linked = await tx.posCustomer.findMany({ where: { ...at, memberId: member.id }, take: 2 });
  return linked.length === 1 ? linked[0] : null;
}

/** Fatura penceresinde seçilecek alıcılar: önerilen (`label: null`) ve kartın ek fatura kayıtları. */
export async function ticketBuyers(tx: Tx, s: CardScope, ticketId: string) {
  const buyer = await ticketBuyer(tx, s, ticketId);
  const first = buyer ? [{ label: null, ...buyer }] : [];
  // Borcu cariye yazılmış adisyonun faturası yalnız o cariye kesilir.
  const owed = await tx.posTicketPayment.count({ where: { ticketId, status: 'SUCCESS', partyId: { not: null } } });
  const c = owed ? null : await ticketCustomer(tx, s, ticketId);
  return [...first, ...(c ? readDetails(s, c).taxes.map(x => ({ source: 'CUSTOMER' as const, ...x })) : [])];
}

/** Karta bağlı indirimler: müşterinin türüne ya da üyesine tanımlanmış açık kampanyalar. */
async function ownPromotions(tx: Tx, s: CardScope, c: PosCustomer, member: Links['member']) {
  const mine = [...(c.typeId ? [{ customerTypeIds: { has: c.typeId } }] : []), ...(member ? [{ memberIds: { has: member.id } }] : [])];
  return mine.length ? tx.posPromotion.findMany({
    where: { businessId: s.businessId, active: true, archivedAt: null, AND: [{ OR: mine }, { OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }] },
    select: { id: true, name: true }, orderBy: { name: 'asc' },
  }) : [];
}

/** Adisyonun önerilen alıcısı. Borcu cariye yazıldıysa fatura yalnız o cariye kesilebilir. */
export async function ticketBuyer(tx: Tx, s: CardScope, ticketId: string) {
  const owed = await tx.posTicketPayment.findFirst({ where: { ticketId, status: 'SUCCESS', partyId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { partyId: true } });
  const party = owed?.partyId ? partyBilling(await tx.ledgerParty.findFirst({ where: { ...partyWhere(s), id: owed.partyId }, select: PARTY })) : null;
  if (owed && !party) return null;
  const c = await ticketCustomer(tx, s, ticketId);
  const card = c && billing(s, c, (await linksOf(tx, s, [c])).get(c.id)!.party);
  return party && card?.taxId !== party.taxId ? party : card;
}

/**
 * Kaydedilecek kart alanları. Gönderilmeyen alan değişmez, `null` boşaltır.
 * `mayLink`: cari ve üye bağını yalnız yönetici kurar; borç ve puan o kişiye yazılır.
 */
export async function cardData(tx: Tx, s: CardScope, dto: CardFields & { kind?: string }, known: Row | null, id: string, mayLink: boolean): Promise<Prisma.PosCustomerUncheckedUpdateInput> {
  const data: Prisma.PosCustomerUncheckedUpdateInput = {};
  if (dto.typeId) {
    const type = await tx.posCustomerType.findFirst({ where: { id: dto.typeId, businessId: s.businessId, archivedAt: null } });
    if (!type) throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_TYPE_NOT_FOUND', message: tmsg('Müşteri türü bulunamadı.') });
    Object.assign(data, { typeId: type.id, kind: type.name });
  } else if (dto.kind !== undefined || dto.typeId === null) {
    const kind = clean(dto.kind ?? known?.kind ?? '');
    if (!kind) throw new BadRequestException(tmsg('Müşteri türünü seçin ya da yazın.'));
    // Eski ekran yalnız metin gönderir: tanımlı türün adı yazıldıysa o tür seçilmiş sayılır.
    const type = dto.typeId === null ? null : known?.typeId && kind === known.kind ? { id: known.typeId, name: known.kind }
      : await tx.posCustomerType.findFirst({ where: { businessId: s.businessId, nameKey: foldTr(kind), archivedAt: null } });
    Object.assign(data, { typeId: type?.id ?? null, kind: type?.name ?? kind });
  }
  if (dto.tax !== undefined) data.taxCipher = dto.tax ? sealConnectionSecret(taxKey(s, id), taxOf(dto.tax)) : null;
  if (DETAILS.some(k => dto[k] !== undefined)) data.detailsCipher = sealDetails(s, id, known, dto);
  if (dto.code !== undefined) {
    data.code = dto.code ? clean(dto.code).toUpperCase() : null;
    if (data.code && await tx.posCustomer.count({ where: { branchId: s.branchId, code: data.code, id: { not: id } } })) {
      throw new ConflictException({ statusCode: 409, code: 'CUSTOMER_CODE_IN_USE', message: tmsg('Bu müşteri kodu başka bir müşteride.') });
    }
  }
  if (dto.partyId === undefined && dto.memberId === undefined) return data;
  if (!mayLink) throw new ForbiddenException({ statusCode: 403, code: 'CUSTOMER_LINK_NOT_ALLOWED', message: tmsg('Müşteriyi cariye ya da üyeye bağlama yetkiniz yok.') });
  if (dto.partyId && !await tx.ledgerParty.count({ where: { ...partyWhere(s), id: dto.partyId } })) {
    throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_PARTY_NOT_FOUND', message: tmsg('Cari bu işletmede bulunamadı.') });
  }
  if (dto.memberId) {
    const member = await tx.loyaltyMember.findFirst({ where: { ...memberWhere(s), id: dto.memberId }, select: MEMBER });
    if (!member) throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_MEMBER_NOT_FOUND', message: tmsg('Üye bu işletmede bulunamadı.') });
    if (!member.phoneHash) throw new ConflictException({ statusCode: 409, code: 'CUSTOMER_MEMBER_NO_PHONE', message: tmsg('Üyenin telefonu yok. Önce üye kartına telefon ekleyin.') });
  }
  if (dto.partyId !== undefined) data.partyId = dto.partyId;
  if (dto.memberId !== undefined) data.memberId = dto.memberId;
  return data;
}

async function customerOf(tx: Tx, s: CardScope, id: string) {
  const c = await tx.posCustomer.findFirst({ where: { id, accountId: s.accountId, branchId: s.branchId } });
  if (!c) throw new NotFoundException('Müşteri bulunamadı.');
  return c;
}

/** Yalnız gönderilen alanlar değişir. */
export async function updateCustomer(tx: Tx, s: CardScope, actor: AuditActor, id: string, dto: UpdateCustomerDto, may: { link: boolean; bill: boolean }) {
  await settings(tx, s, true);
  await holdTypes(tx, s.businessId);
  const c = await customerOf(tx, s, id);
  const data = await cardData(tx, s, dto, c, id, may.link);
  if (dto.name !== undefined) data.name = clean(dto.name);
  if (dto.phone !== undefined) {
    const phone = normalizeMobile(dto.phone);
    if (!phone) throw new BadRequestException('Geçerli bir cep telefonu girin.');
    const phoneHash = phoneRefHash(phone);
    if (phoneHash !== c.phoneHash) {
      if (await tx.posCustomer.count({ where: { branchId: s.branchId, phoneHash } })) {
        throw new ConflictException({ statusCode: 409, code: 'CUSTOMER_PHONE_IN_USE', message: tmsg('Bu telefonla kayıtlı başka bir müşteri var.') });
      }
      Object.assign(data, { phoneHash, phoneCipher: sealConnectionSecret(connectionId(s, id), phone) });
    }
  }
  const { phoneCipher: _cipher, taxCipher, detailsCipher, ...plain } = data;
  // Şifreli metin her seferinde başkadır; eşitlik açık hâliyle bakılır.
  const fields = Object.keys(plain).filter(k => plain[k as keyof typeof plain] !== c[k as keyof PosCustomer]).map(k => (k === 'phoneHash' ? 'phone' : k));
  if (taxCipher !== undefined && JSON.stringify(readTax(s, c)) !== JSON.stringify(readTax(s, { id, taxCipher: taxCipher as string | null }))) fields.push('tax');
  if (detailsCipher !== undefined) {
    const was = readDetails(s, c), now = readDetails(s, { id, detailsCipher: detailsCipher as string | null });
    fields.push(...DETAILS.filter(k => JSON.stringify(was[k]) !== JSON.stringify(now[k])));
  }
  if (fields.length) {
    await tx.posCustomer.update({ where: { id, branchId: s.branchId }, data });
    await audit(tx, actor, { action: 'pos.customer_updated', entityType: 'PosCustomer', entityId: id, meta: { branchId: s.branchId, fields: fields.sort() } });
  }
  return customerDetail(tx, s, id, may.bill, 0);
}

const PAGE = 20;
export const pageSizeOf = (v?: string) => (v && /^\d{1,3}$/.test(v) ? Math.min(Math.max(Number(v), 1), 100) : PAGE);

/** Müşterinin adisyonları (`t`) ve paket kaydı (`d`): FROM ve WHERE. */
async function ticketsOf(tx: Tx, s: CardScope, c: PosCustomer, links: Links) {
  const { accountId, branchId } = s;
  // Ortak üyelikte üyenin kasadaki adisyonları tek kartta sayılır.
  const refs = refsOf(c, links.member && (await memberCard(tx, s, links.member))?.id === c.id ? links.member : null);
  return Prisma.sql`
    FROM pos_tickets t LEFT JOIN pos_deliveries d ON d.account_id = t.account_id AND d.ticket_id = t.id
    WHERE t.account_id = ${accountId}::uuid AND t.branch_id = ${branchId}::uuid AND t.status <> 'MERGED'
      AND t.id IN (SELECT ticket_id FROM pos_deliveries WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND customer_id = ${c.id}::uuid
        UNION SELECT x.id FROM pos_tickets x WHERE x.account_id = ${accountId}::uuid AND x.branch_id = ${branchId}::uuid AND x.customer_ref = ANY(${refs}::text[]))
      AND (d.customer_id IS NULL OR d.customer_id = ${c.id}::uuid)`;
}

/**
 * Kart ve sipariş geçmişi. Paket siparişleri müşteri kimliğinden, kasadaki
 * adisyonlar telefonundan ya da üyesinden bulunur. İptal ve birleştirilmiş
 * adisyon toplama girmez; iade düşülür, tamamı iade edilen sipariş sayılmaz.
 * `mayBill`: fatura bilgisini yalnız tahsilat yetkisi olan görür.
 */
export async function customerDetail(tx: Tx, s: CardScope, id: string, mayBill: boolean, page: number, pageSize = PAGE) {
  const c = await customerOf(tx, s, id);
  const links = (await linksOf(tx, s, [c])).get(id)!;
  const addresses = await tx.posAddress.findMany({ where: { branchId: s.branchId, customerId: id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
  const mine = await ticketsOf(tx, s, c, links);
  const back = Prisma.sql`(t.status = 'PAID' AND t.refunded_total > 0 AND t.refunded_total >= t.total)`;
  const [sum] = await tx.$queryRaw<{ rows: number; orders: number; total: bigint; refunded: bigint; cancelled: number; open: number; refundedOrders: number; firstAt: Date | null; lastAt: Date | null }[]>(Prisma.sql`
    SELECT count(*)::int AS rows,
      count(*) FILTER (WHERE t.status = 'PAID' AND NOT ${back})::int AS orders,
      coalesce(sum(t.total::bigint - t.refunded_total) FILTER (WHERE t.status = 'PAID'), 0)::bigint AS total,
      coalesce(sum(t.refunded_total::bigint) FILTER (WHERE t.status = 'PAID'), 0)::bigint AS refunded,
      count(*) FILTER (WHERE t.status = 'CANCELLED')::int AS cancelled,
      count(*) FILTER (WHERE t.status = 'OPEN')::int AS open,
      count(*) FILTER (WHERE ${back})::int AS "refundedOrders",
      min(t.opened_at) FILTER (WHERE t.status = 'PAID') AS "firstAt", max(t.opened_at) FILTER (WHERE t.status = 'PAID') AS "lastAt" ${mine}`);
  const orders = await tx.$queryRaw<{ ticketId: string; number: number; at: Date; closedAt: Date | null; orderType: string; channel: string | null; status: string; total: number; refunded: number; deliveryId: string | null; deliveryStatus: string | null; paymentChannel: string | null; cart: Prisma.JsonValue; addressId: string | null; note: string | null }[]>(Prisma.sql`
    SELECT t.id AS "ticketId", t.number, t.opened_at AS at, t.closed_at AS "closedAt", t.order_type AS "orderType", t.channel, t.status, t.total, t.refunded_total AS refunded,
      d.id AS "deliveryId", d.status AS "deliveryStatus", d.payment_channel AS "paymentChannel",
      d.items AS cart, d.address_id AS "addressId", d.note ${mine}
    ORDER BY t.opened_at DESC, t.id DESC LIMIT ${pageSize} OFFSET ${page * pageSize}`);
  const lines = orders.length ? await tx.posTicketLine.findMany({ where: { ticketId: { in: orders.map(o => o.ticketId) }, parentLineId: null, removedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { ticketId: true, name: true, quantity: true, total: true } }) : [];
  const total = Number(sum.total);
  const { taxes, ...details } = readDetails(s, c);
  return {
    customer: {
      id, name: c.name, code: c.code, ...details, kind: c.kind, typeId: c.typeId, createdAt: c.createdAt, phone: openConnectionSecret<string>(connectionId(s, id), c.phoneCipher),
      tax: mayBill ? readTax(s, c) : null, billing: mayBill ? billing(s, c, links.party) : null, hasTax: !!c.taxCipher, ...linkView(links),
      taxes: mayBill ? taxes : null, taxCount: taxes.length, promotions: await ownPromotions(tx, s, c, links.member),
      /** Üye bağı elle mi kuruldu; değilse aynı telefondan bulundu. */
      memberLinked: !!links.member && links.member.id === c.memberId,
      addresses: addresses.map(a => ({ id: a.id, address: a.address, neighborhood: a.neighborhood, note: a.note, location: a.location, expiresAt: a.expiresAt, label: a.label,
        contact: a.contactCipher ? openConnectionSecret<string>(connectionId(s, a.id), a.contactCipher) : '' })),
    },
    stats: { orders: sum.orders, total, refunded: Number(sum.refunded), average: sum.orders ? Math.round(total / sum.orders) : null,
      cancelled: sum.cancelled, open: sum.open, refundedOrders: sum.refundedOrders, firstAt: sum.firstAt, lastAt: sum.lastAt },
    history: { page, pageSize, count: sum.rows, orders: orders.map(({ total, refunded, cart, addressId, note, ...o }) => ({ ...o, total, refunded, net: o.status === 'PAID' ? total - refunded : 0,
      /** Yeni siparişe olduğu gibi gönderilecek sepet; arama yanıtındaki `last` ile aynı biçim. */
      repeat: Array.isArray(cart) && cart.length ? { items: cart, addressId, paymentChannel: o.paymentChannel, note, createdAt: o.at, ticket: { orderType: o.orderType, total } } : null,
      items: lines.filter(l => l.ticketId === o.ticketId).map(l => ({ name: l.name, quantity: Number(l.quantity), total: l.total })) })) },
  };
}

/**
 * Müşterinin ödenmiş siparişlerinin tahmini maliyeti ve kârı: satış raporuyla aynı
 * hesap (satış günündeki malzeme fiyatı, bugünkü reçete, KDV hariç gelir, iade düşülür).
 * Bilinmeyen maliyet boştur; kapsam `covered`/`lines` ile döner.
 */
export async function customerCost(tx: Tx, access: Access, s: CardScope, id: string) {
  const c = await customerOf(tx, s, id);
  const none = (state: Exclude<CostState, 'OK'>) => ({ state, text: noCostInfo(state).text, cost: null, base: null, grossProfit: null, margin: null, covered: 0, lines: 0 });
  const { accountId, branchId, businessId } = s;
  if (!(await isModuleEnabled(tx, 'STOCK')) || access.moduleBlockedAt('STOCK', branchId)) return none('STOCK_OFF');
  if (!seesCost(access, [{ id: branchId, businessId }])) return none('NO_PERMISSION');
  const mine = await ticketsOf(tx, s, c, (await linksOf(tx, s, [c])).get(id)!);
  const sales = (await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH p AS (SELECT t.id, t.sale_id ${mine} AND t.status = 'PAID')
    SELECT sale_id AS id FROM p WHERE sale_id IS NOT NULL
    UNION SELECT r.sale_id FROM pos_refunds r JOIN p ON p.id = r.ticket_id WHERE r.account_id = ${accountId}::uuid AND r.sale_id IS NOT NULL`)).map(r => r.id);
  const { currency } = await tx.business.findFirstOrThrow({ where: { id: businessId }, select: { currency: true } });
  const { parts, basis } = await loadCostParts(tx, {
    label: Prisma.sql`''`, from: Prisma.sql`FROM sales s`, sales: Prisma.sql`s.account_id = ${accountId}::uuid AND s.id = ANY(${sales}::uuid[]) AND s.status = 'COMPLETED'`,
    items: Prisma.sql`TRUE`, revenue: signed(ITEM_REVENUE), base: ITEM_BASE,
  }, [{ id: businessId, currency }], currency);
  const { totals, info } = productCosts(parts, [''], false, basis);
  return { state: 'OK' as const, text: info.text, cost: totals.cost, base: totals.costBase, grossProfit: totals.grossProfit, margin: totals.margin, covered: totals.covered, lines: totals.lines };
}
