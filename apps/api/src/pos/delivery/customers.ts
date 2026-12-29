import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { audit, type AuditActor } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { normalizeMobile, phoneRefHash } from '../../sales/customer-ref';
import { buildXlsx } from '../../timesheet/xlsx';
import { type CardScope, cardData, DETAILS, linksOf, linkView } from './customer-card';
import { holdTypes } from './customer-types';
import type { CardFields, CustomerDto } from './delivery.dto';
import { connectionId, Scope } from './drivers';
import { settings } from './settings';
import { foldTr, trContains } from '../../db/tr-search';
import { tmsg } from '../../i18n/msg';

export function phoneOf(raw: string) {
  const number = normalizeMobile(raw);
  if (!number) throw new BadRequestException('Geçerli bir cep telefonu girin.');
  return number;
}
export function addressContact(s: Scope, a: { id: string; contactCipher: string | null }) {
  return a.contactCipher ? openConnectionSecret<string>(connectionId(s, a.id), a.contactCipher) : '';
}
const withAddresses = () => ({ addresses: { where: { expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } } }) satisfies Prisma.PosCustomerInclude;
type CustomerRow = Prisma.PosCustomerGetPayload<{ include: { addresses: true } }>;
const view = (s: Scope, { id, name, code, kind, typeId, phoneCipher, addresses }: CustomerRow) => ({
  id, name, code, kind, typeId, phone: openConnectionSecret<string>(connectionId(s, id), phoneCipher),
  addresses: addresses.map(a => ({ id: a.id, address: a.address, neighborhood: a.neighborhood, note: a.note, location: a.location, expiresAt: a.expiresAt, label: a.label, contact: addressContact(s, a) })),
});
const RESULTS = 30;
/**
 * Ad ve tip veritabanında süzülür: yalnız gösterilecek kayıtların telefonu açılır. Tam telefon özetinden bulunur.
 * Telefonun bir parçası özetten bulunamaz; o aramada yalnız telefonlar okunur, adresler ve öteki alanlar okunmaz.
 */
async function matching(tx: Tx, s: Scope, query: string): Promise<Prisma.PosCustomerWhereInput> {
  const { branchId } = s;
  const q = query.trim();
  const number = normalizeMobile(q);
  if (number) return { branchId, phoneHash: phoneRefHash(number) };
  if (!foldTr(q)) return { branchId };
  const text: Prisma.PosCustomerWhereInput[] = [trContains('name', q), trContains('kind', q), trContains('code', q)];
  const digits = /^[+()0-9 -]+$/.test(q) ? q.replace(/\D/g, '') : '';
  if (digits) {
    const phones = await tx.posCustomer.findMany({ where: { branchId }, select: { id: true, phoneCipher: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const hits: string[] = [];
    for (const p of phones) {
      if (hits.length === RESULTS) break;
      try { if (openConnectionSecret<string>(connectionId(s, p.id), p.phoneCipher).includes(digits)) hits.push(p.id); } catch { /* Açılamayan kayıt telefonla bulunmaz. */ }
    }
    text.push({ id: { in: hits } });
  }
  return { branchId, OR: text };
}
export async function customers(tx: Tx, s: CardScope, query = '') {
  const { branchId } = s;
  const rows = await tx.posCustomer.findMany({ where: await matching(tx, s, query), include: withAddresses(), orderBy: [{ name: 'asc' }, { id: 'asc' }], take: RESULTS });
  const links = await linksOf(tx, s, rows);
  const result = rows.map(r => ({ ...view(s, r), ...linkView(links.get(r.id)!), hasTax: !!r.taxCipher }));
  const orders = await tx.posDelivery.findMany({
    where: { branchId, customerId: { in: result.map(r => r.id) } },
    distinct: ['customerId'], orderBy: { createdAt: 'desc' }, select: { customerId: true, items: true, addressId: true, paymentChannel: true, note: true, createdAt: true, ticket: { select: { orderType: true, total: true } } }
  });
  return result.map(c => ({ ...c, last: orders.find(o => o.customerId === c.id) ?? null }));
}
const clean = (v: string) => v.trim().replace(/\s+/g, ' ');
/** Hiçbir satır yazılmaz: istek ya adı kabul ederek ya da kayıtlı adla yeniden gönderilir. */
function nameConflict(conflicts: { row: number; customerId: string; name: string }[]) {
  const [first] = conflicts;
  const people = new Set(conflicts.map(c => c.customerId)).size;
  return new ConflictException({ statusCode: 409, code: 'CUSTOMER_NAME_DIFFERENT', conflicts, message: people === 1
    ? tmsg('Bu telefon "{ad}" adına kayıtlı. Kayıtlı adla kaydedin ya da adı müşterinin kartından düzeltin.', { ad: first.name })
    : tmsg('{n} telefon başka adla kayıtlı (ilki {satir}. satır, "{ad}"). Dosyadaki adları düzeltip yeniden yükleyin.', { n: people, satir: first.row, ad: first.name }) });
}
/** `mayLink`: cari ve üye bağını kurabilir. */
export async function saveCustomers(tx: Tx, s: CardScope, rows: CustomerDto[], actor: AuditActor, mayLink: boolean) {
  const { accountId, branchId } = s;
  const cfg = await settings(tx, s, true);
  await holdTypes(tx, s.businessId);
  const expiresAt = new Date(Date.now() + cfg.branch.retention * 86400000);
  const ids = [];
  const conflicts: { row: number; customerId: string; name: string }[] = [];
  for (const [i, row] of rows.entries()) {
    const phone = phoneOf(row.phone);
    const phoneHash = phoneRefHash(phone);
    let name = clean(row.name), card: CardFields & { kind?: string } = row;
    if (!name || (!row.typeId && !clean(row.kind ?? ''))) throw new BadRequestException('Ad ve müşteri tipi gerekli.');
    const known = await tx.posCustomer.findFirst({ where: { branchId, phoneHash }, select: { id: true, name: true, kind: true, typeId: true, phoneHash: true, detailsCipher: true } });
    const id = known?.id ?? randomUUID();
    if (known && foldTr(known.name) !== foldTr(name) && row.onNameConflict !== 'UPDATE') {
      if (row.onNameConflict === 'KEEP') [name, card] = [known.name, { tax: row.tax, partyId: row.partyId, memberId: row.memberId, code: row.code, email: row.email, gender: row.gender, extra: row.extra }];
      // Kendi adresiyle gelen satır o karttan açılmıştır: ad bilerek düzeltiliyor.
      else if (!row.addressId || !await tx.posAddress.count({ where: { branchId, customerId: id, id: row.addressId } })) {
        conflicts.push({ row: i + 1, customerId: id, name: known.name });
        continue;
      }
    }
    const data = await cardData(tx, s, card, known, id, mayLink);
    if (known) await tx.posCustomer.update({ where: { id, branchId }, data: { ...data, name } });
    else await tx.posCustomer.create({ data: { ...data, id, accountId, branchId, name, phoneHash, phoneCipher: sealConnectionSecret(connectionId(s, id), phone) } as Prisma.PosCustomerUncheckedCreateInput });
    const fields = known ? [...(known.name !== name ? ['name'] : []), ...(['tax', 'partyId', 'memberId', 'code', ...DETAILS] as const).filter(k => row[k] !== undefined)] : [];
    if (fields.length) await audit(tx, actor, { action: 'pos.customer_updated', entityType: 'PosCustomer', entityId: id, meta: { branchId, fields: fields.sort() } });
    ids.push(id);
    const address = row.address?.trim();
    if (!address) continue;
    const place = { address, note: row.note?.trim() ?? '', location: row.location?.trim() ?? '', expiresAt };
    const scope = { branchId, customerId: id };
    const found = await tx.posAddress.findFirst({ where: { ...scope, ...(row.addressId ? { id: row.addressId } : { address }) } });
    if (row.addressId && !found) throw new NotFoundException('Adres bulunamadı.');
    const addressId = found?.id ?? randomUUID();
    const contactCipher = row.contact?.trim() ? sealConnectionSecret(connectionId(s, addressId), phoneOf(row.contact)) : null;
    // Eski ekran mahalleyi göndermez: adres değiştiyse eski mahalle yanlış bölge seçtirmesin.
    const neighborhood = row.neighborhood?.trim() ?? (found?.address === address ? found.neighborhood : '');
    Object.assign(place, { neighborhood, label: row.label?.trim() ?? found?.label ?? '', contactCipher: row.contact === undefined ? found?.contactCipher : contactCipher });
    if (found) {
      await checkAddress(tx, s, found.id);
      await tx.posAddress.update({ where: { id: found.id, accountId, branchId }, data: place });
    } else await tx.posAddress.create({ data: { id: addressId, accountId, ...scope, ...place } });
  }
  if (conflicts.length) throw nameConflict(conflicts);
  return { ids };
}
async function checkAddress(tx: Tx, s: Scope, addressId: string) {
  if (await tx.posDelivery.count({ where: { branchId: s.branchId, addressId, completedAt: null } })) throw new ConflictException('Adres açık siparişte kullanılıyor.');
}
export async function removeAddress(tx: Tx, s: Scope, id: string) {
  await settings(tx, s, true);
  await checkAddress(tx, s, id);
  const r = await tx.posAddress.deleteMany({ where: { branchId: s.branchId, id } });
  if (!r.count) throw new NotFoundException('Adres bulunamadı.');
  return { ok: true };
}
export async function exportAddresses(tx: Tx, s: Scope, lang: Lang = 'tr') {
  const T = (key: string) => t(lang, key);
  const list = await tx.posCustomer.findMany({ where: { branchId: s.branchId }, include: withAddresses(), orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  const rows = list.map(c => view(s, c)).flatMap(c => (c.addresses.length ? c.addresses : [null]).map(a => [c.name, c.kind, c.phone, a?.address ?? '', a?.note ?? '', a?.location ?? '', a?.label ?? '', a?.contact ?? '']));
  return buildXlsx([{ name: T('Adresler'), rows: [[T('Ad'), T('Tip'), T('Telefon'), T('Adres'), T('Not'), T('Konum'), T('Adres adı'), T('İrtibat telefonu')], ...rows], widths: [24, 16, 18, 50, 32, 28, 22, 18] }]);
}
