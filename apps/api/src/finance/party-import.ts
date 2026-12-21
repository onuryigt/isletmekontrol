/**
 * Cari kart içe aktarma (k-cihaz). Dosya tarayıcıda okunur ve sütunlar
 * ortak eşleme seçicisiyle (web `components/ColumnMapper`) alanlara bağlanır;
 * sunucuya yalnız alan anahtarlı satırlar gelir. Önce deneme (`dryRun`),
 * sonra hatasız satırlar tek işlemde yazılır. Kartlar elle açılan kartla aynı
 * kurallara uyar: vergi numarası denetimi, aynı vergi no ya da aynı adla ikinci
 * kart açılmaz (dosya içinde de). Var olan kart değiştirilmez, "atlanır".
 *
 * Kardo'da cari içe aktarma haritada yok; ürün içe aktarmasıyla aynı akış ve
 * aynı eşleme seçicisi burada da var. Dışa aktarılan cari listesi (Excel)
 * doğrudan geri yüklenebilir: başlıkları aynıdır.
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsObject, IsUUID } from 'class-validator';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { Tx } from '../db/prisma.service';
import { actorName, requireAny } from './finance-common';
import { normalizeTaxId, taxIdError } from './ledger';
import { clean, coversAnyBranch, nameKey, PARTY_WRITERS } from './ledger-common';
import { tmsg } from '../i18n/msg';

export const PARTY_IMPORT_MAX_ROWS = 2000;

export class PartyImportDto {
  @IsUUID() businessId!: string;
  @IsBoolean() dryRun!: boolean;
  @IsArray() @ArrayMaxSize(PARTY_IMPORT_MAX_ROWS) @IsObject({ each: true }) @Type(() => Object) rows!: Record<string, unknown>[];
}

/** Alanlar: anahtar, dosya başlığı (dışa aktarmayla aynı) ve uzunluk sınırı. */
export const PARTY_IMPORT_COLUMNS = [
  { key: 'name', header: 'Ad', max: 120 },
  { key: 'kind', header: 'Tür', max: 40 },
  { key: 'contactName', header: 'İlgili kişi', max: 80 },
  { key: 'phone', header: 'Telefon', max: 30 },
  { key: 'email', header: 'E-posta', max: 120 },
  { key: 'address', header: 'Adres', max: 300 },
  { key: 'city', header: 'Şehir', max: 60 },
  { key: 'taxOffice', header: 'Vergi dairesi', max: 80 },
  { key: 'taxId', header: 'Vergi no', max: 20 },
  { key: 'iban', header: 'IBAN', max: 40 },
  { key: 'paymentTermDays', header: 'Vade (gün)', max: 3 },
] as const;

type Key = (typeof PARTY_IMPORT_COLUMNS)[number]['key'];
const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PartyImportRow {
  row: number;
  action: 'CREATE' | 'SKIP' | 'ERROR';
  name: string;
  code: string;
  messages: string[];
}

const text = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() || null : null);

/** "Tedarikçi", "Müşteri", "Tedarikçi, Müşteri" ya da "ikisi". Boşsa tedarikçi. */
export function partyKind(raw: string | null): { isSupplier: boolean; isCustomer: boolean } | null {
  if (!raw) return { isSupplier: true, isCustomer: false };
  const k = raw.toLocaleLowerCase('tr');
  const supplier = /tedarik|satıcı|supplier/.test(k);
  const customer = /müşteri|musteri|alıcı|customer/.test(k);
  if (/ikisi|her ikisi|both/.test(k)) return { isSupplier: true, isCustomer: true };
  if (!supplier && !customer) return null;
  return { isSupplier: supplier, isCustomer: customer };
}

/** Tek satırı doğrular; kart verisi ya da hata iletileri döner. */
export function readPartyRow(input: Record<string, unknown>) {
  const messages: string[] = [];
  const v = {} as Record<Key, string | null>;
  for (const c of PARTY_IMPORT_COLUMNS) {
    const t = text(input[c.key]);
    if (t && t.length > c.max) messages.push(`${c.header} en çok ${c.max} karakter olabilir.`);
    v[c.key] = t;
  }
  const name = clean(v.name);
  if (!name) messages.push('Ad boş.');
  const kind = partyKind(v.kind);
  if (!kind) messages.push('Tür "Tedarikçi", "Müşteri" ya da ikisi olmalı.');
  const email = v.email?.toLowerCase() ?? null;
  if (email && !EMAIL_RE.test(email)) messages.push('E-posta adresi geçersiz.');
  const taxId = normalizeTaxId(v.taxId);
  const taxError = taxIdError(taxId);
  if (taxError) messages.push(taxError);
  const iban = (v.iban ?? '').replace(/\s/g, '').toUpperCase() || null;
  if (iban && (!IBAN_RE.test(iban) || (iban.startsWith('TR') && iban.length !== 26))) messages.push('IBAN geçersiz. Türkiye IBAN numarası TR ile başlar ve 26 hanedir.');
  let paymentTermDays: number | null = null;
  if (v.paymentTermDays) {
    const n = Number(v.paymentTermDays.replace(',', '.'));
    if (!Number.isInteger(n) || n < 0 || n > 365) messages.push('Vade 0 ile 365 gün arasında tam sayı olmalı.');
    else paymentTermDays = n;
  }
  const data = {
    name: name ?? '',
    ...(kind ?? { isSupplier: true, isCustomer: false }),
    contactName: clean(v.contactName),
    phone: clean(v.phone),
    email,
    address: clean(v.address),
    city: clean(v.city),
    taxOffice: clean(v.taxOffice),
    taxId,
    iban,
    paymentTermDays,
  };
  return { data, messages };
}

export async function importParties(tx: Tx, access: Access, dto: PartyImportDto) {
  requireAny(access, PARTY_WRITERS);
  const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { id: true, name: true, archivedAt: true } });
  if (!business) throw new NotFoundException('İşletme bulunamadı.');
  if (!(await coversAnyBranch(tx, access, dto.businessId, PARTY_WRITERS))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  if (business.archivedAt) throw new BadRequestException('Arşivlenmiş işletmeye kart açılamaz.');
  if (dto.rows.length > PARTY_IMPORT_MAX_ROWS) throw new BadRequestException(tmsg('Bir dosyada en çok {max} satır içe aktarılabilir.', { max: PARTY_IMPORT_MAX_ROWS }));

  const existing = await tx.ledgerParty.findMany({ where: { businessId: dto.businessId }, select: { name: true, taxId: true, archivedAt: true } });
  const byTax = new Map(existing.filter((e) => e.taxId).map((e) => [e.taxId as string, e]));
  const byName = new Map(existing.map((e) => [nameKey(e.name), e]));
  const fileTax = new Map<string, number>();
  const fileName = new Map<string, number>();

  const out: PartyImportRow[] = [];
  const toCreate: ReturnType<typeof readPartyRow>['data'][] = [];
  dto.rows.forEach((raw, i) => {
    const row = Number.isInteger(raw.__row) ? (raw.__row as number) : i + 2;
    const { data, messages } = readPartyRow(raw);
    const base = { row, name: data.name, code: data.taxId ?? '' };
    if (messages.length) return out.push({ ...base, action: 'ERROR', messages });
    const key = nameKey(data.name);
    const sameTax = data.taxId ? byTax.get(data.taxId) : undefined;
    // Elle açmadaki kural: adı aynı iki firma ancak ikisinin de vergi numarası varsa ayrı kart olur.
    const sameName = byName.get(key);
    const nameClash = sameName && !(data.taxId && sameName.taxId);
    if (sameTax || nameClash) {
      const other = (sameTax ?? sameName)!;
      return out.push({ ...base, action: 'SKIP', messages: [`Kart zaten var: ${other.name}${other.archivedAt ? ' (arşivde)' : ''}. Değiştirilmedi.`] });
    }
    if (data.taxId && fileTax.has(data.taxId)) return out.push({ ...base, action: 'ERROR', messages: [`Aynı vergi numarası dosyada ${fileTax.get(data.taxId)}. satırda da var.`] });
    if (fileName.has(key) && !data.taxId) return out.push({ ...base, action: 'ERROR', messages: [`Aynı ad dosyada ${fileName.get(key)}. satırda da var.`] });
    if (data.taxId) fileTax.set(data.taxId, row);
    fileName.set(key, row);
    toCreate.push(data);
    out.push({ ...base, action: 'CREATE', messages: [[data.isSupplier ? 'Tedarikçi' : null, data.isCustomer ? 'Müşteri' : null].filter(Boolean).join(', ')] });
  });

  const summary = {
    total: out.length,
    create: out.filter((r) => r.action === 'CREATE').length,
    skip: out.filter((r) => r.action === 'SKIP').length,
    error: out.filter((r) => r.action === 'ERROR').length,
  };
  if (!dto.dryRun && toCreate.length) {
    const actor = await actorName(tx, access);
    for (const data of toCreate) {
      const row = await tx.ledgerParty.create({
        data: { ...data, accountId: access.accountId, businessId: dto.businessId, createdById: access.membershipId, createdByName: actor },
        select: { id: true },
      });
      await audit(tx, access, {
        action: 'ledger.party_created',
        entityType: 'LEDGER_PARTY',
        entityId: row.id,
        meta: { name: data.name, businessName: business.name, isSupplier: data.isSupplier, isCustomer: data.isCustomer, taxId: data.taxId, via: 'IMPORT' },
      });
    }
  }
  return { dryRun: dto.dryRun, summary, rows: out };
}
