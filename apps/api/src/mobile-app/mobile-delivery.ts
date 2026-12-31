/**
 * Üye uygulamasından eve servis: adresin bölgesi, ücreti ve müşteri kartı. Kurallar paket ekranınınkidir
 * (`zones.ts`, `customers.ts`); burada yalnız üyenin yazdığı adres o kayıtlara bağlanır.
 *
 * Telefon doğrulanmamış olabilir, kart başkasının çıkabilir: üyeye karttaki adres hiç gösterilmez. Kayıtlı adres,
 * üyenin kendi siparişinde yazdığıdır (`mobile_orders.home_cipher`); kimliği o siparişin kimliğidir.
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { phoneOf, saveCustomers } from '../pos/delivery/customers';
import { connectionId, type Scope } from '../pos/delivery/drivers';
import { settings } from '../pos/delivery/settings';
import { listZones, quoteZone } from '../pos/delivery/zones';
import { phoneRefHash } from '../sales/customer-ref';
import type { AppDeliveryDto } from './mobile-app.dto';

/** Tanımlı bir müşteri türü değildir: uygulamanın açtığı kart, hesapta görünmeyen türe özel bir kampanya getirmez. */
const KIND = 'Uygulama';
type Member = { id: string; name: string; phone: string | null };
/** Üyenin yazdıkları. `address`: kartta bu siparişin açtığı adres. */
type Home = { address: string; neighborhood: string; phone: string; note: string; opened?: string };
const clean = (text: string | undefined) => text?.trim().replace(/\s+/g, ' ') ?? '';
/** Ekranda alışılmış yazımıyla: 0532… */
const local = (phone: string) => phone.replace(/^90(?=\d{10}$)/, '0');
const homeOf = (s: Scope, o: { id: string; homeCipher: string | null }) => openConnectionSecret<Home>(connectionId(s, o.id), o.homeCipher!);

/** Üyenin bu şubede yazdığı, süresi dolmamış adresler; en son kullanılan önce. */
async function ownHomes(tx: Tx, s: Scope, memberId: string) {
  const orders = await tx.mobileOrder.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, memberId, homeCipher: { not: null }, homeUntil: { gt: new Date() } },
    orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, homeCipher: true },
  });
  return orders.map((o) => ({ id: o.id, ...homeOf(s, o) }));
}
/** Aynı adresin son yazılışı. */
async function ownAddresses(tx: Tx, s: Scope, memberId: string) {
  const seen = new Set<string>();
  return (await ownHomes(tx, s, memberId)).filter((h) => {
    const key = JSON.stringify([h.neighborhood, h.address]);
    return !seen.has(key) && seen.add(key);
  });
}

/** Adres penceresi: telefon, kayıtlı adresler ve teslimat yapılan mahalleler. Ücret adres yazılınca söylenir. */
export async function deliveryForm(tx: Tx, s: Scope, member: Member) {
  const { zonesActive, zones } = await listZones(tx, s);
  const active = zones.filter((z) => z.active);
  return {
    phone: member.phone && local(member.phone), zonesActive, everywhere: active.some((z) => z.everywhere),
    neighborhoods: [...new Set(active.flatMap((z) => z.neighborhoods))].sort((a, b) => a.localeCompare(b, 'tr')),
    addresses: (await ownAddresses(tx, s, member.id)).slice(0, 5).map(({ id, address, neighborhood, note, phone }) => ({ id, address, neighborhood, note, phone: local(phone) })),
  };
}

/** Yazılan ya da seçilen adres; hiçbir şey kaydetmez. Bölge dışı adres, eksik telefon ve başkasının adresi burada reddedilir. */
export async function checkDelivery(tx: Tx, s: Scope, member: Member, dto: AppDeliveryDto) {
  const saved = dto.addressId ? (await ownHomes(tx, s, member.id)).find((a) => a.id === dto.addressId) : null;
  if (dto.addressId && !saved) throw new NotFoundException('Adres bulunamadı.');
  const address = saved ? saved.address : clean(dto.address);
  if (!address) throw new BadRequestException(tmsg('Teslimat adresini yazın.'));
  const written = dto.phone?.trim() || saved?.phone || member.phone;
  if (!written) throw new BadRequestException(tmsg('Kuryenin arayabileceği cep telefonunu yazın.'));
  const phone = phoneOf(written);
  const neighborhood = saved ? saved.neighborhood : clean(dto.neighborhood);
  const { fee, minimum } = await quoteZone(tx, s, { address, neighborhood });
  return { address, neighborhood, phone, note: dto.note === undefined ? saved?.note ?? '' : clean(dto.note), fee, minimum };
}
export type CheckedDelivery = Awaited<ReturnType<typeof checkDelivery>>;

/**
 * Siparişin müşteri kartı ve adresi. Karttaki hiçbir şey değişmez: ad, not, konum ve mahalle kasanındır. Aynı adres
 * ve mahalle kartta varsa o kullanılır, yoksa yeni adres eklenir. Üyenin kurye notu adrese değil siparişe yazılır.
 */
export async function holdDelivery(tx: Tx, s: Scope & { businessId: string }, member: Member, d: CheckedDelivery) {
  const at = { branchId: s.branchId }, phoneHash = phoneRefHash(d.phone);
  // Aynı anda gelen iki sipariş aynı kartı ve adresi görür.
  const cfg = await settings(tx, s, true);
  const known = await tx.posCustomer.findFirst({ where: { ...at, phoneHash }, select: { id: true } });
  const customerId = known?.id ?? (await saveCustomers(tx, s, [{ name: member.name.slice(0, 80), phone: d.phone, kind: KIND, typeId: null }], { accountId: s.accountId, userId: null }, false)).ids[0];
  const until = new Date(Date.now() + cfg.branch.retention * 86400000);
  const place = { ...at, customerId, address: d.address, neighborhood: d.neighborhood };
  const kept = await tx.posAddress.findFirst({ where: { ...place, expiresAt: { gt: new Date() } }, select: { id: true } });
  const addressId = kept?.id ?? randomUUID();
  if (!kept) await tx.posAddress.create({ data: { ...place, id: addressId, accountId: s.accountId, note: '', location: '', expiresAt: until } });
  const home: Home = { address: d.address, neighborhood: d.neighborhood, phone: d.phone, note: d.note, ...(kept ? {} : { opened: addressId }) };
  return {
    customerId, addressId, note: d.note,
    /** Uygulama siparişine yazılacaklar. */
    trace: (orderId: string) => ({ homeCipher: sealConnectionSecret(connectionId(s, orderId), home), homeUntil: until, homeCardId: known ? null : customerId }),
  };
}

/** Saklama süresi dolan adresler. */
export async function forgetExpired(tx: Tx, now = new Date()) {
  return (await tx.mobileOrder.updateMany({ where: { homeCipher: { not: null }, homeUntil: { lte: now } }, data: { homeCipher: null, homeUntil: null } })).count;
}

/**
 * Silinen üyenin eve servis izi: yazdığı adresler, kurye notları ve yalnız onun siparişleri için açılmış müşteri kartı.
 * Süren siparişin adresi ve kartı kuryede olduğu için kalır; adres saklama süresi dolunca silinir.
 */
export async function forgetMemberHomes(tx: Tx, accountId: string, memberId: string) {
  const orders = await tx.mobileOrder.findMany({ where: { accountId, memberId, kind: 'PICKUP' }, select: { id: true, branchId: true, deliveryId: true, homeCipher: true, homeCardId: true } });
  if (!orders.length) return;
  const mine = orders.flatMap((o) => o.deliveryId ?? []);
  const live = await tx.posDelivery.findMany({ where: { accountId, id: { in: mine }, completedAt: null }, select: { id: true } });
  const done = mine.filter((id) => !live.some((d) => d.id === id));
  await tx.posDelivery.updateMany({ where: { accountId, id: { in: done }, channel: 'DELIVERY' }, data: { note: KIND } });
  for (const branchId of new Set(orders.map((o) => o.branchId))) {
    const at = { accountId, branchId };
    const here = orders.filter((o) => o.branchId === branchId);
    const cards = here.flatMap((o) => o.homeCardId ?? []);
    const opened = here.flatMap((o) => (o.homeCipher && homeOf(at, o).opened) || []);
    const others = await tx.posDelivery.findMany({ where: { ...at, customerId: { in: cards }, id: { notIn: done } }, distinct: ['customerId'], select: { customerId: true } });
    const free = cards.filter((id) => !others.some((d) => d.customerId === id));
    await tx.posCustomer.deleteMany({ where: { ...at, id: { in: free }, kind: KIND, typeId: null, partyId: null, memberId: null, taxCipher: null, reservations: { none: {} }, addresses: { none: { id: { notIn: opened }, expiresAt: { gt: new Date() } } } } });
    const used = await tx.posDelivery.findMany({ where: { ...at, addressId: { in: opened }, id: { notIn: done } }, select: { addressId: true } });
    await tx.posAddress.deleteMany({ where: { ...at, id: { in: opened.filter((id) => !used.some((d) => d.addressId === id)) } } });
  }
  await tx.mobileOrder.updateMany({ where: { id: { in: orders.map((o) => o.id) } }, data: { homeCipher: null, homeUntil: null, homeCardId: null } });
}
