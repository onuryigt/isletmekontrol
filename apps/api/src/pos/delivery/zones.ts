/**
 * Teslimat bölgesi: haritasız, mahalle listesiyle (docs/sozlesme/teslimat-bolgesi.md).
 * Şubede etkin bölge yoksa hiçbir denetim yapılmaz. Bölge yalnız işletmenin kendi
 * aldığı ve adrese giden siparişte aranır; platform siparişinin alanı ve ücreti platformundur.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PosDeliveryZone } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { countryRules } from '../../businesses/countries';
import { foldTr } from '../../db/tr-search';
import { tmsg } from '../../i18n/msg';
import { vatOf } from '../money';
import type { ZoneDto, ZoneQuoteDto } from './delivery.dto';
import type { Scope } from './drivers';
import { settings } from './settings';

const MAX_ZONES = 100;
const words = (text: string) => foldTr(text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' '));
const MARK = /^(mahallesi|mahalle|mah|mh)$/;

/** "Cumhuriyet Mah. (Şişli)": mahallenin adı ve sondaki ayraçta yazan ilçesi. */
function placeOf(name: string) {
  const [, plain = name, inside = ''] = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(name) ?? [];
  const parts = words(plain).split(' ');
  while (parts.length > 1 && MARK.test(parts[parts.length - 1])) parts.pop();
  return { key: parts.join(' '), district: words(inside) };
}

/** "Caferağa Mah." ile "CAFERAĞA MAHALLESİ" aynı mahalledir; ilçesi başka yazılan aynı ad ayrı mahalledir. */
export function neighborhoodKey(name: string) {
  const { key, district } = placeOf(name);
  return district ? `${key} (${district})` : key;
}

type ZoneLike = Pick<PosDeliveryZone, 'neighborhoods'>;
export type ZoneMatch<Z> = { zone: Z; neighborhood: string | null } | { zone: null; reason: 'OUT' | 'UNKNOWN' | 'DISTRICT' };

/**
 * Mahalle alanı doluysa yalnız o geçerlidir. Boşsa açık adreste "… Mah." yazımından önceki ad
 * okunur (bugünkü ekran mahalleyi ayrı sormaz). Birden çok ad uyarsa en uzunu; iki ayrı bölge kalırsa ya da
 * işaretlerden yalnız biri listedeyse belirsizdir.
 * Mahallesiz bölge öteki bütün adresleri alır. Adreste listedeki bir ad geçiyor ama mahalle olduğu yazmıyorsa
 * ücret tahmin edilmez, mahalle sorulur.
 * İlçesiyle yazılmış mahalle yalnız adreste o ilçe de geçiyorsa tutar; geçmiyorsa ilçe sorulur (`DISTRICT`).
 */
export function matchZone<Z extends ZoneLike>(zones: Z[], address: { neighborhood?: string | null; address?: string | null }): ZoneMatch<Z> {
  const names = zones.flatMap(zone => zone.neighborhoods.map(neighborhood => ({ zone, neighborhood, ...placeOf(neighborhood) })));
  const rest = zones.find(z => !z.neighborhoods.length);
  const out = (): ZoneMatch<Z> => (rest ? { zone: rest, neighborhood: null } : { zone: null, reason: 'OUT' });
  const parts = words(address.address ?? '').split(' ');
  const text = ` ${parts.join(' ')} `;
  /** Aynı adlı mahallelerden adrese uyanı; ilçesi anlaşılmıyorsa `null`. */
  const pick = (same: typeof names) => {
    const near = same.filter(n => n.district && text.includes(` ${n.district} `));
    if (near.length) return near.length === 1 ? near[0] : null;
    return same.find(n => !n.district) ?? null;
  };
  const given = placeOf(address.neighborhood ?? '');
  if (given.key) {
    const same = names.filter(n => n.key === given.key);
    if (!same.length) return out();
    const hit = given.district ? same.find(n => n.district === given.district) ?? same.find(n => !n.district) : pick(same);
    return hit ? { zone: hit.zone, neighborhood: hit.neighborhood } : given.district ? out() : { zone: null, reason: 'DISTRICT' };
  }
  const marks = parts.flatMap((w, i) => i > 0 && MARK.test(w) && !(i > 1 && MARK.test(parts[i - 1])) ? [i] : []);
  const hits = marks.flatMap(at => {
    const before = parts.slice(0, at).join(' ');
    const fits = names.filter(n => before === n.key || before.endsWith(' ' + n.key)).sort((a, b) => b.key.length - a.key.length);
    return fits.length ? [pick(fits.filter(n => n.key === fits[0].key))] : [];
  });
  if (!hits.length) {
    if (marks.length) return out();
    return rest && !names.some(n => text.includes(` ${n.key} `)) ? out() : { zone: null, reason: 'UNKNOWN' };
  }
  const found = hits.flatMap(h => (h ? [h] : []));
  if (found.length < hits.length) return { zone: null, reason: 'DISTRICT' };
  return found.length < marks.length || new Set(found.map(h => h.zone)).size > 1 ? { zone: null, reason: 'UNKNOWN' } : { zone: found[0].zone, neighborhood: found[0].neighborhood };
}

const activeZones = (tx: Tx, s: Scope) =>
  tx.posDeliveryZone.findMany({ where: { accountId: s.accountId, branchId: s.branchId, active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
export const zonesOn = async (tx: Tx, s: Scope) =>
  await tx.posDeliveryZone.count({ where: { accountId: s.accountId, branchId: s.branchId, active: true } }) > 0;

/** Etkin bölge yoksa `null`; bölge dışı ya da mahallesi okunamayan adreste 400. */
export async function resolveZone(tx: Tx, s: Scope, address: { neighborhood?: string | null; address?: string | null }) {
  const zones = await activeZones(tx, s);
  if (!zones.length) return null;
  const match = matchZone(zones, address);
  if (match.zone) return match;
  throw new BadRequestException(match.reason === 'OUT'
    ? { statusCode: 400, code: 'DELIVERY_OUT_OF_ZONE', message: tmsg('Adres teslimat bölgesinin dışında.') }
    : match.reason === 'DISTRICT' ? { statusCode: 400, code: 'DELIVERY_ZONE_UNKNOWN', message: tmsg('Bu adda mahalle birden çok ilçede var. Adrese ilçeyi de yazıp yeniden deneyin.') }
    : { statusCode: 400, code: 'DELIVERY_ZONE_UNKNOWN', message: tmsg('Adresin mahallesi belirlenemedi. Adrese mahalleyi yazıp yeniden deneyin.') });
}

/** `cart`: teslimat ücreti hariç sepet. Bölgenin kendi alt sınırı varsa şubeninkinin yerine geçer. */
export function checkZoneMinimum(zone: Pick<PosDeliveryZone, 'name' | 'minimum'>, cart: number) {
  if (zone.minimum === null || cart >= zone.minimum) return;
  throw new BadRequestException({ statusCode: 400, code: 'DELIVERY_ZONE_MINIMUM', message: tmsg('Sepet teslimat bölgesinin alt sınırının altında.'),
    zoneName: zone.name, minimum: zone.minimum, cartTotal: cart });
}

/** Sipariş öncesi: adresin bölgesi, alt sınırı ve ücreti. Kaydetmez; sipariş aynı kuralı yeniden uygular. */
export async function quoteZone(tx: Tx, s: Scope, dto: ZoneQuoteDto) {
  let address: { neighborhood?: string; address?: string } = dto;
  if (dto.addressId) {
    const row = await tx.posAddress.findFirst({ where: { id: dto.addressId, accountId: s.accountId, branchId: s.branchId, expiresAt: { gt: new Date() } } });
    if (!row) throw new NotFoundException('Adres bulunamadı.');
    address = row;
  }
  const { minimum: branchMinimum } = (await settings(tx, s)).branch;
  const match = await resolveZone(tx, s, address);
  if (!match) return { zonesActive: false, zone: null, neighborhood: null, minimum: branchMinimum, fee: 0, feeTax: 0, taxRateBp: null };
  const { zone, neighborhood } = match;
  return { zonesActive: true, zone: { id: zone.id, name: zone.name }, neighborhood, minimum: zone.minimum ?? branchMinimum,
    fee: zone.fee, feeTax: vatOf(zone.fee, zone.taxRateBp), taxRateBp: zone.fee ? zone.taxRateBp : null };
}

const view = (z: PosDeliveryZone) => ({ id: z.id, name: z.name, neighborhoods: z.neighborhoods, everywhere: !z.neighborhoods.length, minimum: z.minimum, fee: z.fee, taxRateBp: z.taxRateBp, active: z.active, sortOrder: z.sortOrder });
export async function listZones(tx: Tx, s: Scope) {
  const zones = await tx.posDeliveryZone.findMany({ where: { accountId: s.accountId, branchId: s.branchId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  const branch = await tx.branch.findFirst({ where: { id: s.branchId, accountId: s.accountId }, select: { business: { select: { country: true } } } });
  return { zonesActive: zones.some(z => z.active), zones: zones.map(view), /** Ücrette seçilebilen KDV oranları. */ taxRates: countryRules(branch?.business.country).rates };
}

/** Ekleme ve düzenleme siparişle aynı şube kilidini alır: sipariş yarım değişmiş bölge görmez. */
export async function saveZone(tx: Tx, s: Scope, access: Access, dto: ZoneDto, id?: string) {
  await settings(tx, s, true);
  const scope = { accountId: s.accountId, branchId: s.branchId };
  const all = await tx.posDeliveryZone.findMany({ where: scope });
  const old = all.find(z => z.id === id);
  if (id && !old) throw new NotFoundException('Teslimat bölgesi bulunamadı.');
  if (!old && all.length >= MAX_ZONES) throw new BadRequestException('Bir şubeye en çok 100 teslimat bölgesi eklenir.');
  const name = dto.name.trim().replace(/\s+/g, ' ');
  const byKey = new Map((dto.everywhere ? [] : dto.neighborhoods).map(n => n.trim().replace(/\s+/g, ' ')).filter(n => neighborhoodKey(n)).reverse().map(n => [neighborhoodKey(n), n]));
  const neighborhoods = [...byKey.values()].reverse();
  if (!name || (!dto.everywhere && !neighborhoods.length)) throw new BadRequestException('Bölge adı ve en az bir mahalle girin.');
  if (dto.fee && dto.taxRateBp == null) throw new BadRequestException('Teslimat ücretinin KDV oranını seçin.');
  const others = all.filter(z => z.id !== id);
  if (others.some(z => foldTr(z.name) === foldTr(name))) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_ZONE_NAME', message: tmsg('Bu adda bir teslimat bölgesi var.') });
  const active = dto.active ?? old?.active ?? true;
  const rest = dto.everywhere && active && others.find(z => z.active && !z.neighborhoods.length);
  if (rest) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_ZONE_EVERYWHERE', zoneName: rest.name,
    message: tmsg('Öteki bütün adresleri zaten {bölge} bölgesi alıyor.', { bölge: rest.name }) });
  if (active) for (const z of others) {
    const same = z.active && z.neighborhoods.find(n => byKey.has(neighborhoodKey(n)));
    if (same) throw new ConflictException({ statusCode: 409, code: 'DELIVERY_ZONE_OVERLAP', neighborhood: same, zoneName: z.name,
      message: tmsg('{mahalle} mahallesi zaten {bölge} bölgesinde.', { mahalle: same, bölge: z.name }) });
  }
  const data = { name, neighborhoods, minimum: dto.minimum ?? null, fee: dto.fee ?? 0, taxRateBp: dto.taxRateBp ?? 0, active, sortOrder: dto.sortOrder ?? old?.sortOrder ?? all.length };
  const row = old ? await tx.posDeliveryZone.update({ where: { id: old.id, ...scope }, data }) : await tx.posDeliveryZone.create({ data: { ...scope, ...data } });
  await audit(tx, access, { action: old ? 'pos.delivery_zone_updated' : 'pos.delivery_zone_created', entityType: 'PosDeliveryZone', entityId: row.id,
    meta: { branchId: s.branchId, name, fee: data.fee, taxRateBp: data.taxRateBp, minimum: data.minimum, active, neighborhoods: neighborhoods.length,
      ...(old ? { previousFee: old.fee, previousMinimum: old.minimum, previousActive: old.active } : {}) } });
  return view(row);
}

/** Geçmiş siparişte bölgenin adı ve ücreti kayıtlı kaldığı için bölge silinebilir. */
export async function removeZone(tx: Tx, s: Scope, access: Access, id: string) {
  await settings(tx, s, true);
  const where = { id, accountId: s.accountId, branchId: s.branchId };
  const old = await tx.posDeliveryZone.findFirst({ where });
  if (!old) throw new NotFoundException('Teslimat bölgesi bulunamadı.');
  await tx.posDeliveryZone.delete({ where });
  await audit(tx, access, { action: 'pos.delivery_zone_removed', entityType: 'PosDeliveryZone', entityId: id, meta: { branchId: s.branchId, name: old.name, fee: old.fee } });
  return { ok: true };
}
