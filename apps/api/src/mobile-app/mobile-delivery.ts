/**
 * Üye uygulamasından eve servis: adresin bölgesi, ücreti ve müşteri kartı. Kurallar paket ekranınınkidir
 * (`zones.ts`, `customers.ts`); burada yalnız üyenin yazdığı adres o kayıtlara bağlanır.
 *
 * Telefon doğrulanmamış olabilir: üye başkasının numarasını yazarsa o kartın adresleri gösterilmez ve
 * kullandırılmaz. Kayıtlı adres, üyenin kendi uygulama siparişlerinde kullanılmış adrestir.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { phoneOf, saveCustomers } from '../pos/delivery/customers';
import type { Scope } from '../pos/delivery/drivers';
import { settings } from '../pos/delivery/settings';
import { listZones, quoteZone } from '../pos/delivery/zones';
import { phoneRefHash } from '../sales/customer-ref';
import type { AppDeliveryDto } from './mobile-app.dto';

const KIND = 'Bireysel';
type Member = { id: string; name: string; phone: string | null };
const clean = (text: string | undefined) => text?.trim().replace(/\s+/g, ' ') ?? '';

/** Üyenin bu şubede kullandığı, süresi dolmamış adresler; en son kullanılan önce. */
async function ownAddresses(tx: Tx, s: Scope, memberId: string) {
  const orders = await tx.mobileOrder.findMany({ where: { accountId: s.accountId, branchId: s.branchId, memberId, kind: 'PICKUP' }, orderBy: { createdAt: 'desc' }, take: 50, select: { deliveryId: true } });
  const used = await tx.posDelivery.findMany({ where: { branchId: s.branchId, id: { in: orders.flatMap((o) => o.deliveryId ?? []) }, addressId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { addressId: true } });
  const ids = [...new Set(used.map((d) => d.addressId!))];
  const rows = new Map((await tx.posAddress.findMany({ where: { branchId: s.branchId, id: { in: ids }, expiresAt: { gt: new Date() } } })).map((a) => [a.id, a]));
  return ids.flatMap((id) => rows.get(id) ?? []);
}

/** Adres penceresi: telefon, kayıtlı adresler ve teslimat yapılan mahalleler. Ücret adres yazılınca söylenir. */
export async function deliveryForm(tx: Tx, s: Scope, member: Member) {
  const { zonesActive, zones } = await listZones(tx, s);
  const active = zones.filter((z) => z.active);
  return {
    phone: member.phone, zonesActive, everywhere: active.some((z) => z.everywhere),
    neighborhoods: [...new Set(active.flatMap((z) => z.neighborhoods))].sort((a, b) => a.localeCompare(b, 'tr')),
    addresses: (await ownAddresses(tx, s, member.id)).slice(0, 5).map(({ id, address, neighborhood, note }) => ({ id, address, neighborhood, note })),
  };
}

/** Yazılan ya da seçilen adres; hiçbir şey kaydetmez. Bölge dışı adres, eksik telefon ve başkasının adresi burada reddedilir. */
export async function checkDelivery(tx: Tx, s: Scope, member: Member, dto: AppDeliveryDto) {
  const saved = dto.addressId ? (await ownAddresses(tx, s, member.id)).find((a) => a.id === dto.addressId) : null;
  if (dto.addressId && !saved) throw new NotFoundException('Adres bulunamadı.');
  const address = saved ? saved.address : dto.address?.trim() ?? '';
  if (!address) throw new BadRequestException(tmsg('Teslimat adresini yazın.'));
  const phone = dto.phone?.trim() || member.phone;
  if (!saved && !phone) throw new BadRequestException(tmsg('Kuryenin arayabileceği cep telefonunu yazın.'));
  if (!saved) phoneOf(phone!);
  const neighborhood = saved ? saved.neighborhood : clean(dto.neighborhood);
  const { fee, minimum } = await quoteZone(tx, s, { address, neighborhood });
  return { saved, address, neighborhood, phone, note: clean(dto.note), fee, minimum };
}
export type CheckedDelivery = Awaited<ReturnType<typeof checkDelivery>>;

/**
 * Siparişin müşteri kartı ve adresi. Kayıtlı kartın adı değişmez. Aynı adres ikinci kez yazılmaz: süren
 * siparişin adresi değişmesin. Yeni tarif bu yüzden adrese değil siparişin notuna düşer (`note`).
 */
export async function holdDelivery(tx: Tx, s: Scope & { businessId: string }, member: Member, d: CheckedDelivery) {
  if (d.saved) return { customerId: d.saved.customerId, addressId: d.saved.id, note: d.note === d.saved.note ? '' : d.note };
  const phoneHash = phoneRefHash(phoneOf(d.phone!));
  const at = { branchId: s.branchId };
  const find = async () => {
    const card = await tx.posCustomer.findFirst({ where: { ...at, phoneHash }, select: { id: true } });
    const address = card && await tx.posAddress.findFirst({ where: { ...at, customerId: card.id, address: d.address, neighborhood: d.neighborhood, expiresAt: { gt: new Date() } }, select: { id: true, note: true } });
    return address ? { customerId: card.id, addressId: address.id, note: address.note === d.note ? '' : d.note } : null;
  };
  // Aynı anda gelen iki sipariş aynı kartı ve adresi görür.
  await settings(tx, s, true);
  const kept = await find();
  if (kept) return kept;
  await saveCustomers(tx, s, [{ name: member.name.slice(0, 80), phone: d.phone!, kind: KIND, onNameConflict: 'KEEP', address: d.address, neighborhood: d.neighborhood, note: d.note }], { accountId: s.accountId, userId: null }, false);
  return (await find())!;
}
