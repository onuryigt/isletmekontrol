import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { normalizeMobile, phoneRefHash } from '../../sales/customer-ref';
import { buildXlsx } from '../../timesheet/xlsx';
import type { StaffCtx } from '../pos-auth.service';
import { visibleIds } from '../ticket-scope';
import type { CustomerDto } from './delivery.dto';
import { connectionId, Scope } from './drivers';
import { settings } from './settings';

export function phoneOf(raw: string) {
  const number = normalizeMobile(raw);
  if (!number) throw new BadRequestException('Geçerli bir cep telefonu girin.');
  return number;
}
export function addressContact(s: Scope, a: { id: string; contactCipher: string | null }) {
  return a.contactCipher ? openConnectionSecret<string>(connectionId(s, a.id), a.contactCipher) : '';
}
export async function customers(tx: Tx, s: Scope, query = '', all = false, ctx?: StaffCtx) {
  const { branchId } = s;
  const q = query.trim();
  const number = normalizeMobile(q);
  const digits = /^[+()0-9 -]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const rows = await tx.posCustomer.findMany({
    where: { branchId, ...(number ? { phoneHash: phoneRefHash(number) } : {}) },
    include: { addresses: { where: { expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } } },
    orderBy: { name: 'asc' },
  });
  const list = rows.map(({ id, name, kind, phoneCipher, addresses }) => ({
    id, name, kind, phone: openConnectionSecret<string>(connectionId(s, id), phoneCipher),
    addresses: addresses.map(a => ({ id: a.id, address: a.address, note: a.note, location: a.location, expiresAt: a.expiresAt, label: a.label, contact: addressContact(s, a) })),
  })).filter(c => number || (digits && c.phone.includes(digits)) || [c.name, c.kind].some(v => v.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr'))));
  if (all) return list;
  const result = list.slice(0, 30);
  const orders = await tx.posDelivery.findMany({
    where: { branchId, customerId: { in: result.map(r => r.id) } },
    distinct: ['customerId'], orderBy: { createdAt: 'desc' }, select: { ticketId: true, customerId: true, items: true, addressId: true, paymentChannel: true, note: true, createdAt: true, ticket: { select: { orderType: true, total: true } } }
  });
  // Kendi adisyonlarıyla sınırlı kişi siparişi yineleyebilir; başkasının adisyonunun tutarını görmez.
  const mine = ctx && await visibleIds(tx, ctx, orders.map(o => o.ticketId));
  const last = new Map(orders.map(({ ticketId, ...o }) => [o.customerId, mine && !mine.has(ticketId) ? { ...o, ticket: { ...o.ticket, total: null } } : o]));
  return result.map(c => ({ ...c, last: last.get(c.id) ?? null }));
}
export async function saveCustomers(tx: Tx, s: Scope, rows: CustomerDto[]) {
  const { accountId, branchId } = s;
  const cfg = await settings(tx, s, true);
  const expiresAt = new Date(Date.now() + cfg.branch.retention * 86400000);
  const ids = [];
  for (const row of rows) {
    const phone = phoneOf(row.phone);
    const phoneHash = phoneRefHash(phone);
    const name = row.name.trim(), kind = row.kind.trim();
    if (!name || !kind) throw new BadRequestException('Ad ve müşteri tipi gerekli.');
    const id = (await tx.posCustomer.findFirst({ where: { branchId, phoneHash } }))?.id ?? randomUUID();
    const phoneCipher = sealConnectionSecret(connectionId(s, id), phone);
    await tx.posCustomer.upsert({ where: { id }, create: { id, accountId, branchId, name, kind, phoneHash, phoneCipher }, update: { name, kind } });
    ids.push(id);
    const address = row.address?.trim();
    if (!address) continue;
    const data = { address, note: row.note?.trim() ?? '', location: row.location?.trim() ?? '', expiresAt };
    const scope = { branchId, customerId: id };
    const found = await tx.posAddress.findFirst({ where: { ...scope, ...(row.addressId ? { id: row.addressId } : { address }) } });
    if (row.addressId && !found) throw new NotFoundException('Adres bulunamadı.');
    const addressId = found?.id ?? randomUUID();
    const contactCipher = row.contact?.trim() ? sealConnectionSecret(connectionId(s, addressId), phoneOf(row.contact)) : null;
    Object.assign(data, { label: row.label?.trim() ?? found?.label ?? '', contactCipher: row.contact === undefined ? found?.contactCipher : contactCipher });
    if (found) {
      await checkAddress(tx, s, found.id);
      await tx.posAddress.update({ where: { id: found.id, accountId, branchId }, data });
    } else await tx.posAddress.create({ data: { id: addressId, accountId, ...scope, ...data } });
  }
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
  const list = await customers(tx, s, '', true);
  const rows = list.flatMap(c => (c.addresses.length ? c.addresses : [null]).map(a => [c.name, c.kind, c.phone, a?.address ?? '', a?.note ?? '', a?.location ?? '', a?.label ?? '', a?.contact ?? '']));
  return buildXlsx([{ name: T('Adresler'), rows: [[T('Ad'), T('Tip'), T('Telefon'), T('Adres'), T('Not'), T('Konum'), T('Adres adı'), T('İrtibat telefonu')], ...rows], widths: [24, 16, 18, 50, 32, 28, 22, 18] }]);
}
