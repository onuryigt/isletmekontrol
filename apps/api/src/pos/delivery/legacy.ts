import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { foldTr } from '../../db/tr-search';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { normalizeMobile, phoneRefHash } from '../../sales/customer-ref';
import { addressContact } from './customers';
import type { CardScope } from './customer-card';
import { holdTypes } from './customer-types';
import { connectionId } from './drivers';
import type { LegacyPreviewDto } from './legacy.controller';
import { settings } from './settings';

// Each supported POS export must map into the same normalized rows before preview.
export const SOURCES = ['GOPOS'] as const;
type Ticket = { digest: string; expires: number };
const stale = () => new ConflictException('Ön izleme geçersiz veya veriler değişti. Dosyayı yeniden kontrol edin.');
const compareKey = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
type Person = { id: string; name: string; kind: string; addresses: Map<string, string> };
type Address = { note: string; label: string; location: string; contact: string };
const fields = (a: Address) => JSON.stringify([a.label, a.note, a.location, a.contact]);

export async function importCustomers(tx: Tx, requestScope: CardScope, userId: string, dto: LegacyPreviewDto, token?: string) {
  // Normalize before deriving encryption contexts and the customer-edit lock.
  const accountId = requestScope.accountId.toLowerCase();
  const branchId = requestScope.branchId.toLowerCase();
  const { businessId } = requestScope;
  const scope = { accountId, branchId };
  // A Market pause must serialize with the whole import. Existing branches
  // without a declaration retain access until explicitly restricted.
  const [installation] = await tx.$queryRaw<{ enabled: boolean; revision: number }[]>`
    SELECT enabled, revision FROM market_installations
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid
      AND integration_key='GOPOS_CUSTOMERS' FOR SHARE`;
  if (installation?.enabled === false)
    throw new ForbiddenException('GoPOS müşteri aktarımı bu şubede Market üzerinden duraklatıldı.');
  const committing = token !== undefined;
  const context = JSON.stringify(['customer-import-v1', accountId, branchId, userId, dto.source]);
  let ticket: Ticket | undefined;
  if (committing) {
    try { ticket = openConnectionSecret<Ticket>(context, token); } catch { throw stale(); }
    if (ticket.expires <= Date.now()) throw stale();
  }
  // Serialize commit with ordinary customer edits and re-evaluate the plan in the same transaction.
  const { branch: { retention } } = await settings(tx, scope, committing);
  const now = Date.now();
  const expiresAt = new Date(now + retention * 86400000);
  const rows = dto.rows.map(r => ({
    name: r.name.trim(), phone: normalizeMobile(r.phone), kind: r.kind?.trim() || '',
    address: r.address?.trim() || '', label: r.label?.trim() || '', note: r.note?.trim() || '',
    location: r.location?.trim() || '', contact: r.contact?.trim() ? normalizeMobile(r.contact) : '',
  }));
  const hashes = rows.map(r => r.phone ? phoneRefHash(r.phone) : '');
  const existing = await tx.posCustomer.findMany({
    where: { accountId, branchId, phoneHash: { in: [...new Set(hashes.filter(Boolean))] } },
    select: { id: true, name: true, kind: true, phoneHash: true, addresses: true },
  });
  const people = new Map<string, Person>();
  for (const person of existing) {
    const addresses = new Map<string, string>();
    for (const a of person.addresses) {
      const key = compareKey(a.address);
      // Don't silently refresh an expired address or merge ambiguous database entries.
      addresses.set(key, a.expiresAt.getTime() <= now || addresses.has(key) ? 'blocked' :
        fields({ ...a, contact: addressContact(scope, a) }));
    }
    people.set(person.phoneHash, { ...person, addresses });
  }

  // Dosyadaki tip tanımlı bir türün adıysa o türdür.
  if (committing) await holdTypes(tx, businessId);
  const types = await tx.posCustomerType.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, nameKey: true } });
  const typeOf = (kind: string) => types.find(t => t.nameKey === foldTr(kind));
  const customers: Prisma.PosCustomerCreateManyInput[] = [];
  const addresses: Prisma.PosAddressCreateManyInput[] = [];
  const issues: { row: number; message: string }[] = [];
  let duplicates = 0;
  for (const [i, r] of rows.entries()) {
    const issue = (message: string) => issues.push({ row: i + 1, message });
    if (!r.name || !r.phone || r.contact === null || Object.values(r).some(v => v?.includes('\0'))) {
      issue('Adı, cep telefonunu ve varsa irtibat numarasını kontrol edin.');
      continue;
    }
    if (!r.address && (r.label || r.note || r.location || r.contact)) {
      issue('Adres ayrıntıları için açık adres gerekli.');
      continue;
    }
    const phoneHash = hashes[i];
    let person = people.get(phoneHash);
    const known = !!person;
    if (!person) {
      const id = randomUUID();
      const text = r.kind || 'Bireysel', type = typeOf(text);
      const kind = type?.name ?? text;
      person = { id, name: r.name, kind, addresses: new Map() };
      people.set(phoneHash, person);
      customers.push({ accountId, branchId, id, name: r.name, kind, typeId: type?.id ?? null, phoneHash,
        phoneCipher: sealConnectionSecret(connectionId(scope, id), r.phone) });
    } else if (compareKey(person.name) !== compareKey(r.name) || (r.kind && compareKey(person.kind) !== compareKey(typeOf(r.kind)?.name ?? r.kind))) {
      issue('Aynı telefon için farklı ad veya müşteri tipi var.');
      continue;
    }
    if (!r.address) {
      if (known) duplicates++;
      continue;
    }
    const key = compareKey(r.address);
    const value = fields({ ...r, contact: r.contact });
    const previous = person.addresses.get(key);
    if (previous !== undefined) {
      if (previous === value) duplicates++;
      else issue('Aynı adresin ayrıntıları farklı veya adresin saklama süresi dolmuş.');
      continue;
    }
    person.addresses.set(key, value);
    const id = randomUUID();
    addresses.push({ id, accountId, branchId, customerId: person.id, address: r.address, label: r.label,
      note: r.note, location: r.location, expiresAt,
      contactCipher: r.contact ? sealConnectionSecret(connectionId(scope, id), r.contact) : null });
  }

  const counts = { total: rows.length, newCustomers: customers.length, newAddresses: addresses.length, duplicates };
  // Bind approval to the exact normalized batch, current matching identities and retention policy.
  const snapshot = existing.map(c => [c.id, c.phoneHash, c.name, c.kind, c.addresses.map(a => [a.id, a.address, a.contactCipher, a.note, a.location, a.label, a.expiresAt]).sort()])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const digest = createHash('sha256').update(JSON.stringify([rows, retention, snapshot, counts, installation?.revision ?? 0])).digest('hex');
  if (!ticket) {
    const token = issues.length || duplicates === rows.length ? null :
      sealConnectionSecret(context, { digest, expires: now + 15 * 60000 });
    return { ...counts, issues, token, committed: false };
  }
  if (issues.length || ticket.expires <= Date.now() || ticket.digest !== digest) throw stale();
  if (customers.length) await tx.posCustomer.createMany({ data: customers });
  if (addresses.length) await tx.posAddress.createMany({ data: addresses });
  await audit(tx, { accountId, userId }, {
    action: 'pos.customers_imported', entityType: 'Branch', entityId: branchId,
    meta: { source: dto.source, ...counts },
  });
  return { ...counts, issues, token: null, committed: true };
}
